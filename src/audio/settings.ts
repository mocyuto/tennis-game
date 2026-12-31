export type Channel = 'bgm' | 'se';
export type ChannelSettings = { volume: number; muted: boolean };
export type SoundSettings = Record<Channel, ChannelSettings>;

const KEY = 'tennis-game.sound';
const DEFAULT_CHANNEL: ChannelSettings = { volume: 0.7, muted: false };
export const DEFAULT_SETTINGS: SoundSettings = { bgm: DEFAULT_CHANNEL, se: DEFAULT_CHANNEL };

function parseChannel(value: unknown): ChannelSettings {
  const { volume, muted } = (value ?? {}) as Record<string, unknown>;
  const valid = typeof volume === 'number' && volume >= 0 && volume <= 1;
  return {
    volume: valid ? volume : DEFAULT_CHANNEL.volume,
    muted: typeof muted === 'boolean' ? muted : DEFAULT_CHANNEL.muted,
  };
}

// BGMとSEに分かれていない以前の形式は、両方に同じ値を適用
export function parseSettings(value: unknown): SoundSettings {
  const { bgm, se } = (value ?? {}) as Record<string, unknown>;
  return { bgm: parseChannel(bgm ?? value), se: parseChannel(se ?? value) };
}

export function loadSettings(): SoundSettings {
  try {
    return parseSettings(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: SoundSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // 保存できない場合は、開いている間だけ有効
  }
}
