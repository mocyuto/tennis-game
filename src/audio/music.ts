import { CHORDS, NORMAL, STEPS_PER_BAR, TENSE, parseMelody, type Song } from './song';

// 容量を抑えた、BGM用の標本化周波数
const RATE = 32000;
// 効果音が埋もれない大きさ
const PEAK = 0.45;
const DUCKED = 0.25;

const frequency = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);

// 1音分の音量の変化。sustainは、鳴り終わりに残る割合
function pluck(gain: AudioParam, at: number, seconds: number, level: number, sustain: number): void {
  gain.setValueAtTime(0, at);
  gain.linearRampToValueAtTime(level, at + 0.004);
  gain.exponentialRampToValueAtTime(level * sustain, at + seconds * 0.85);
  gain.linearRampToValueAtTime(0, at + seconds * 0.98);
}

// 楽器ごとに1組の音源を使い回し、音程と音量の予約だけで曲を組み立て
function arrange(context: OfflineAudioContext, { stepSeconds, bars }: Song): void {
  const gainTo = (out: AudioNode, value: number) => {
    const node = new GainNode(context, { gain: value });
    node.connect(out);
    return node;
  };
  const filterTo = (out: AudioNode, type: BiquadFilterType, cutoff: number) => {
    const node = new BiquadFilterNode(context, { type, frequency: cutoff });
    node.connect(out);
    return node;
  };
  const oscillator = (out: AudioNode, type: OscillatorType, detune = 0) => {
    const node = new OscillatorNode(context, { type, detune });
    node.connect(out);
    node.start();
    return node.frequency;
  };

  const master = new DynamicsCompressorNode(context, { threshold: -14, ratio: 4, attack: 0.004, release: 0.12 });
  master.connect(context.destination);

  // 付点8分のこだま
  const echo = new DelayNode(context, { delayTime: stepSeconds * 3 });
  echo.connect(gainTo(echo, 0.35));
  echo.connect(master);
  const echoed = gainTo(master, 1);
  echoed.connect(gainTo(echo, 0.28));

  const lead = gainTo(filterTo(echoed, 'lowpass', 5200), 0);
  const leadPitches = [
    oscillator(lead, 'sawtooth', -9),
    oscillator(lead, 'sawtooth', 9),
    oscillator(lead, 'square'),
  ];
  const arp = gainTo(filterTo(echoed, 'lowpass', 3600), 0);
  const arpPitch = oscillator(arp, 'square');
  const bass = gainTo(filterTo(master, 'lowpass', 900), 0);
  const bassPitches = [oscillator(bass, 'sawtooth'), oscillator(bass, 'square', 5)];
  const pad = gainTo(filterTo(master, 'lowpass', 2600), 0);
  const padPitches = [0, 1, 2].map((voice) => {
    const pan = new StereoPannerNode(context, { pan: (voice - 1) * 0.7 });
    pan.connect(pad);
    return [oscillator(pan, 'sawtooth', -11), oscillator(pan, 'sawtooth', 11)];
  });

  const noise = context.createBuffer(1, RATE * 2, RATE);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const hiss = new AudioBufferSourceNode(context, { buffer: noise, loop: true });
  hiss.start();
  const kick = gainTo(master, 0);
  const kickPitch = oscillator(kick, 'sine');
  const snare = gainTo(filterTo(master, 'highpass', 1200), 0);
  hiss.connect(snare);
  const snareBody = gainTo(master, 0);
  oscillator(snareBody, 'triangle').value = 190;
  const hat = gainTo(filterTo(master, 'highpass', 7500), 0);
  hiss.connect(hat);
  const crash = gainTo(filterTo(master, 'highpass', 4000), 0);
  hiss.connect(crash);

  bars.forEach(({ section, chord, melody }, bar) => {
    const start = bar * STEPS_PER_BAR * stepSeconds;
    const chorus = section === 'chorus';
    const [root, ...voices] = CHORDS[chord];
    const next = bars[bar + 1]?.section ?? 'verse';
    // サビの直前は、スネアの連打で盛り上げて最後の1拍を空白に
    const lastOfBuild = section === 'build' && next === 'chorus';
    const rolling = section === 'build' && bars[bar + 2]?.section !== 'build';

    for (const { step, length, pitch } of parseMelody(melody)) {
      const at = start + step * stepSeconds;
      leadPitches.forEach((param) => param.setValueAtTime(frequency(pitch), at));
      pluck(lead.gain, at, length * stepSeconds, chorus ? 0.17 : 0.13, 0.55);
    }
    padPitches.forEach((pair, voice) =>
      pair.forEach((param) => param.setValueAtTime(frequency(voices[voice]!), start)),
    );
    if (bar === 0 || bars[bar - 1]!.section !== section) pluck(crash.gain, start, 1.5, 0.3, 0.01);

    for (let step = 0; step < STEPS_PER_BAR; step++) {
      const at = start + step * stepSeconds;
      const beat = step % 4;
      if (lastOfBuild && step >= 12) continue;

      if (beat === 0) {
        // キックのたびに和音を引っ込める、うねり
        pad.gain.setValueAtTime(0, at);
        pad.gain.linearRampToValueAtTime(chorus ? 0.075 : 0.05, at + stepSeconds * 2);
        pad.gain.setValueAtTime(chorus ? 0.075 : 0.05, at + stepSeconds * 3.6);
        pad.gain.linearRampToValueAtTime(0, at + stepSeconds * 3.95);
      }
      if (beat === 0 && !lastOfBuild) {
        kickPitch.setValueAtTime(170, at);
        kickPitch.exponentialRampToValueAtTime(48, at + 0.09);
        pluck(kick.gain, at, 0.26, 0.6, 0.02);
      }
      if (rolling ? lastOfBuild || step % 2 === 0 : step % 8 === 4) {
        const level = rolling ? 0.14 + 0.012 * step : 0.38;
        pluck(snare.gain, at, rolling ? stepSeconds * 0.9 : 0.18, level, 0.02);
        pluck(snareBody.gain, at, stepSeconds * 0.8, level * 0.8, 0.02);
      }
      // 裏拍を強めたハイハット
      pluck(hat.gain, at, stepSeconds * (beat === 2 ? 0.9 : 0.4), beat === 2 ? 0.2 : 0.07, 0.03);
      if (beat !== 1) {
        const pitch = root + (beat === 0 ? 0 : 12);
        bassPitches.forEach((param) => param.setValueAtTime(frequency(pitch), at));
        pluck(bass.gain, at, (beat === 0 ? 2 : 1) * stepSeconds, 0.24, 0.4);
      }
      if (section !== 'verse' || bar >= 4) {
        const pitch = voices[step % 3]! + (step % 6 >= 3 ? 24 : 12);
        arpPitch.setValueAtTime(frequency(pitch), at);
        pluck(arp.gain, at, stepSeconds, 0.055, 0.15);
      }
    }
  });
}

// 1周分のBGM。終わりにはみ出したこだまを先頭に重ねた、継ぎ目のない繰り返し用
export async function renderSong(song: Song): Promise<AudioBuffer> {
  const loopLength = Math.round(song.bars.length * STEPS_PER_BAR * song.stepSeconds * RATE);
  const context = new OfflineAudioContext(2, loopLength + RATE * 2, RATE);
  arrange(context, song);
  const rendered = await context.startRendering();
  const loop = new AudioBuffer({ numberOfChannels: 2, length: loopLength, sampleRate: RATE });
  const channels = [0, 1].map((channel) => {
    const from = rendered.getChannelData(channel);
    const to = loop.getChannelData(channel);
    to.set(from.subarray(0, loopLength));
    from.subarray(loopLength).forEach((value, i) => (to[i] = to[i]! + value));
    return to;
  });
  let peak = 0;
  for (const data of channels) for (const value of data) peak = Math.max(peak, Math.abs(value));
  for (const data of channels) for (let i = 0; i < data.length; i++) data[i] = (data[i]! * PEAK) / peak;
  return loop;
}

type Track = { source: AudioBufferSourceNode; gain: GainNode };

// BGMの繰り返し再生。普段の曲は流したままにし、速い曲の間だけ音量を0に
export class Music {
  private readonly output: GainNode;
  private normal: Track | null = null;
  private tense: Track | null = null;
  private tenseBuffer: AudioBuffer | null = null;
  private wantsTense = false;

  constructor(
    private readonly context: AudioContext,
    destination: AudioNode,
  ) {
    this.output = context.createGain();
    this.output.connect(destination);
    // 作れない環境では、BGMなしで続行
    this.load().catch(() => {});
  }

  // 速い曲と普段の曲の切り替え。速い曲は毎回先頭から
  setTense(tense: boolean): void {
    this.wantsTense = tense;
    if (tense === (this.tense !== null) || !this.tenseBuffer) return;
    const { currentTime } = this.context;
    if (this.tense) {
      this.tense.gain.gain.setTargetAtTime(0, currentTime, 0.15);
      this.tense.source.stop(currentTime + 1);
      this.tense = null;
    } else {
      this.tense = this.start(this.tenseBuffer);
    }
    this.normal?.gain.gain.setTargetAtTime(tense ? 0 : 1, currentTime, tense ? 0.05 : 0.3);
  }

  // 勝敗の音を聞かせるための、一時的な引っ込み
  duck(seconds: number): void {
    const { currentTime } = this.context;
    this.output.gain.cancelScheduledValues(currentTime);
    this.output.gain.setTargetAtTime(DUCKED, currentTime, 0.05);
    this.output.gain.setTargetAtTime(1, currentTime + seconds, 0.4);
  }

  private async load(): Promise<void> {
    this.normal = this.start(await renderSong(NORMAL));
    this.tenseBuffer = await renderSong(TENSE);
    this.setTense(this.wantsTense);
  }

  private start(buffer: AudioBuffer): Track {
    const gain = this.context.createGain();
    gain.connect(this.output);
    const source = new AudioBufferSourceNode(this.context, { buffer, loop: true });
    source.connect(gain);
    source.start();
    return { source, gain };
  }
}
