export type SoundSettings = { volume: number; muted: boolean };

const KEY = 'tennis-game.sound';
export const DEFAULT_SETTINGS: SoundSettings = { volume: 0.7, muted: false };

export function parseSettings(value: unknown): SoundSettings {
  const { volume, muted } = (value ?? {}) as Record<string, unknown>;
  const valid = typeof volume === 'number' && volume >= 0 && volume <= 1;
  return {
    volume: valid ? volume : DEFAULT_SETTINGS.volume,
    muted: typeof muted === 'boolean' ? muted : DEFAULT_SETTINGS.muted,
  };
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
