import type { Cue } from './cues';
import { Music } from './music';
import { loadSettings, saveSettings, type Channel, type ChannelSettings, type SoundSettings } from './settings';
import { Synth } from './synth';

type Output = { context: AudioContext; volumes: Record<Channel, GainNode>; synth: Synth; music: Music };

function openOutput(): Output | null {
  try {
    const context = new AudioContext();
    const volumes = { bgm: context.createGain(), se: context.createGain() };
    volumes.bgm.connect(context.destination);
    volumes.se.connect(context.destination);
    return { context, volumes, synth: new Synth(context, volumes.se), music: new Music(context, volumes.bgm) };
  } catch {
    return null;
  }
}

// 効果音とBGMの再生。最初の操作まで、タブが隠れている間、消音中は無音
export class Sound {
  private current = loadSettings();
  private output: Output | null = null;

  constructor() {
    // 自動再生の制限により、操作の中でのみ開始可能
    // 指での操作は、離したときのpointerupでのみ許可
    for (const type of ['pointerdown', 'pointerup', 'keydown'] as const) {
      window.addEventListener(type, () => void this.wake(), true);
    }
    // 消音の切り替えを反映した後に鳴らすため、ボタン側の処理より後に受け取り
    window.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('button')) {
        void this.wake().then(() => this.play({ kind: 'click' }));
      }
    });
    document.addEventListener('visibilitychange', () => void this.sync());
  }

  get settings(): SoundSettings {
    return this.current;
  }

  change(channel: Channel, settings: Partial<ChannelSettings>): void {
    this.current = { ...this.current, [channel]: { ...this.current[channel], ...settings } };
    saveSettings(this.current);
    this.applyVolume(channel);
  }

  play(cue: Cue): void {
    const { volume, muted } = this.current.se;
    if (document.hidden || muted || volume === 0 || this.output?.context.state !== 'running') return;
    this.output.synth.play(cue);
    if (cue.kind === 'result') this.output.music.duck(2);
  }

  // ブレイクポイントとマッチポイントでの、速いBGMへの切り替え
  setTense(tense: boolean): void {
    this.output?.music.setTense(tense);
  }

  hush(): void {
    this.output?.synth.hush();
  }

  private async wake(): Promise<void> {
    if (!this.output) {
      this.output = openOutput();
      this.applyVolume('bgm', true);
      this.applyVolume('se', true);
    }
    await this.sync();
  }

  private async sync(): Promise<void> {
    const context = this.output?.context;
    try {
      await (document.hidden ? context?.suspend() : context?.resume());
    } catch {
      // 音を出せない環境では無音のまま続行
    }
  }

  private applyVolume(channel: Channel, immediate = false): void {
    if (!this.output) return;
    const { volume, muted } = this.current[channel];
    const { context, volumes } = this.output;
    // 聞こえ方に合わせた2乗の変化
    const level = muted ? 0 : volume ** 2;
    volumes[channel].gain.setTargetAtTime(level, context.currentTime, immediate ? 0 : 0.015);
  }
}
