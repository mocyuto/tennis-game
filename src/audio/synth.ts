import type { ShotType } from '../core/shots';
import type { Cue } from './cues';

type HitVoice = {
  // 弦と球の胴鳴り (Hz, 秒)
  body: number;
  bodyTime: number;
  // 当たった瞬間の破裂音 (Hz, 音量)
  snap: number;
  snapLevel: number;
  // 弦が球をこする音 (Hzの変化, 秒, 音量)
  brush: [number, number];
  brushTime: number;
  brushLevel: number;
  level: number;
};

const HITS: Record<ShotType, HitVoice> = {
  topspin: { body: 330, bodyTime: 0.09, snap: 1800, snapLevel: 0.7, brush: [1500, 3200], brushTime: 0.07, brushLevel: 0.25, level: 0.9 },
  slice: { body: 250, bodyTime: 0.06, snap: 1300, snapLevel: 0.35, brush: [5200, 2600], brushTime: 0.16, brushLevel: 0.5, level: 0.8 },
  lob: { body: 210, bodyTime: 0.16, snap: 900, snapLevel: 0.4, brush: [900, 1500], brushTime: 0.08, brushLevel: 0.15, level: 0.9 },
  drop: { body: 430, bodyTime: 0.045, snap: 1100, snapLevel: 0.2, brush: [3600, 2400], brushTime: 0.09, brushLevel: 0.3, level: 0.6 },
  flat: { body: 300, bodyTime: 0.1, snap: 2300, snapLevel: 1.05, brush: [2200, 2200], brushTime: 0.03, brushLevel: 0.15, level: 1 },
  flatServe: { body: 280, bodyTime: 0.12, snap: 2600, snapLevel: 1.3, brush: [2600, 2600], brushTime: 0.03, brushLevel: 0.2, level: 1.1 },
  sliceServe: { body: 300, bodyTime: 0.09, snap: 2200, snapLevel: 0.9, brush: [5600, 3000], brushTime: 0.15, brushLevel: 0.5, level: 1 },
  kickServe: { body: 370, bodyTime: 0.11, snap: 1900, snapLevel: 0.9, brush: [1400, 4600], brushTime: 0.13, brushLevel: 0.5, level: 1 },
};

const WIN_NOTES = [523.25, 659.25, 783.99, 1046.5];
const LOSE_NOTES = [392, 349.23, 293.66];
const NOISE_SECONDS = 1;
const CLAP_SECONDS = 2;
const CLAPS_PER_SECOND = 260;

function noiseBuffer(context: BaseAudioContext): AudioBuffer {
  const buffer = context.createBuffer(1, context.sampleRate * NOISE_SECONDS, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

// 短い破裂音を多数重ねた、繰り返し再生できる拍手
function clapBuffer(context: BaseAudioContext): AudioBuffer {
  const { sampleRate } = context;
  const buffer = context.createBuffer(2, sampleRate * CLAP_SECONDS, sampleRate);
  const clapLength = Math.round(sampleRate * 0.02);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    for (let clap = 0; clap < CLAPS_PER_SECOND * CLAP_SECONDS; clap++) {
      const start = Math.floor(Math.random() * data.length);
      const level = 0.2 + Math.random() * 0.8;
      for (let i = 0; i < clapLength; i++) {
        const at = (start + i) % data.length;
        data[at] = data[at]! + (Math.random() * 2 - 1) * level * Math.exp((-6 * i) / clapLength);
      }
    }
  }
  return buffer;
}

// Web Audioでの効果音の合成
export class Synth {
  private readonly noise: AudioBuffer;
  private readonly claps: AudioBuffer;
  private readonly output: AudioNode;
  // 拍手と勝敗の音。画面の切り替えで中断
  private long: GainNode;

  constructor(
    private readonly context: BaseAudioContext,
    destination: AudioNode,
  ) {
    // 音が重なったときの音割れ防止
    this.output = new DynamicsCompressorNode(context, {
      threshold: -8,
      knee: 6,
      ratio: 20,
      attack: 0.002,
      release: 0.1,
    });
    this.output.connect(destination);
    this.long = this.openLong();
    this.noise = noiseBuffer(context);
    this.claps = clapBuffer(context);
  }

  play(cue: Cue): void {
    switch (cue.kind) {
      case 'hit':
        return this.hit(HITS[cue.type], cue.level, this.panned(cue.pan));
      case 'bounce': {
        const out = this.panned(cue.pan);
        this.tone(out, [190, 95], 0.07, 0.7 * cue.level);
        this.hiss(out, 'lowpass', [1100, 500], 0.04, 0.5 * cue.level);
        return;
      }
      case 'net': {
        const out = this.panned(cue.pan);
        this.tone(out, [110, 70], 0.16, 0.5 * cue.level);
        this.hiss(out, 'bandpass', [700, 350], 0.24, 1.1 * cue.level);
        return;
      }
      case 'applause':
        return cue.game ? this.applause(3, 0.5) : this.applause(1.6, 0.32);
      case 'result':
        if (cue.won) this.applause(4, 0.5);
        return this.melody(cue.won ? WIN_NOTES : LOSE_NOTES, cue.won ? 0.13 : 0.24);
      case 'click':
        return this.tone(this.output, [900, 700], 0.03, 0.08);
    }
  }

  hush(): void {
    this.long.gain.setTargetAtTime(0, this.context.currentTime, 0.05);
    this.long = this.openLong();
  }

  private openLong(): GainNode {
    const node = this.context.createGain();
    node.connect(this.output);
    return node;
  }

  private hit(voice: HitVoice, strength: number, out: AudioNode): void {
    const level = voice.level * strength;
    // 続けて打っても単調にならない程度の音程の揺れ
    const body = voice.body * (0.97 + Math.random() * 0.06);
    this.tone(out, [body * 1.5, body], voice.bodyTime, 0.6 * level);
    this.hiss(out, 'bandpass', [voice.snap, voice.snap], 0.025, 1.4 * voice.snapLevel * level);
    this.hiss(out, 'bandpass', voice.brush, voice.brushTime, voice.brushLevel * level);
  }

  private melody(notes: number[], interval: number): void {
    notes.forEach((note, i) => {
      const last = i === notes.length - 1;
      this.tone(this.long, [note, note], last ? 0.7 : 0.3, 0.22, 'triangle', i * interval);
    });
  }

  private applause(seconds: number, level: number): void {
    const { context } = this;
    const start = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = this.claps;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1500;
    filter.Q.value = 0.6;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(level, start + 0.25);
    gain.gain.setValueAtTime(level, start + seconds * 0.4);
    gain.gain.linearRampToValueAtTime(0, start + seconds);
    source.connect(filter).connect(gain).connect(this.long);
    source.start(start, Math.random() * CLAP_SECONDS);
    source.stop(start + seconds);
  }

  private tone(
    out: AudioNode,
    [from, to]: [number, number],
    seconds: number,
    level: number,
    type: OscillatorType = 'sine',
    delay = 0,
  ): void {
    const start = this.context.currentTime + delay;
    const source = this.context.createOscillator();
    source.type = type;
    source.frequency.setValueAtTime(from, start);
    source.frequency.exponentialRampToValueAtTime(to, start + seconds);
    source.connect(this.decay(start, seconds, level)).connect(out);
    source.start(start);
    source.stop(start + seconds);
  }

  private hiss(
    out: AudioNode,
    type: BiquadFilterType,
    [from, to]: [number, number],
    seconds: number,
    level: number,
  ): void {
    const start = this.context.currentTime;
    const source = this.context.createBufferSource();
    source.buffer = this.noise;
    const filter = this.context.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(from, start);
    filter.frequency.exponentialRampToValueAtTime(to, start + seconds);
    source.connect(filter).connect(this.decay(start, seconds, level)).connect(out);
    source.start(start, Math.random() * (NOISE_SECONDS - seconds));
    source.stop(start + seconds);
  }

  private decay(start: number, seconds: number, level: number): GainNode {
    const node = this.context.createGain();
    node.gain.setValueAtTime(0, start);
    node.gain.linearRampToValueAtTime(level, start + 0.002);
    node.gain.exponentialRampToValueAtTime(level * 0.001, start + seconds);
    return node;
  }

  private panned(pan: number): AudioNode {
    const node = this.context.createStereoPanner();
    node.pan.value = pan;
    node.connect(this.output);
    return node;
  }
}
