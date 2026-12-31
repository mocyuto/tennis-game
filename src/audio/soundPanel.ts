import type { Channel } from './settings';
import type { Sound } from './sound';

// BGMかSEの、消音と音量の操作
function createRow(sound: Sound, channel: Channel, name: string, note: string): HTMLElement {
  const root = document.createElement('li');
  root.innerHTML = `
    <span>${name}<small>${note}</small></span>
    <button type="button"></button>
    <input type="range" min="0" max="100" aria-label="${name}の音量" />
  `;
  const button = root.querySelector('button')!;
  const slider = root.querySelector('input')!;

  const show = () => {
    const { volume, muted } = sound.settings[channel];
    button.textContent = muted ? 'ONにする' : 'OFFにする';
    button.setAttribute('aria-label', `${name}を${button.textContent}`);
    slider.value = String(Math.round(volume * 100));
    root.classList.toggle('muted', muted);
  };
  button.addEventListener('click', () => {
    sound.change(channel, { muted: !sound.settings[channel].muted });
    show();
  });
  slider.addEventListener('input', () => {
    sound.change(channel, { volume: slider.valueAsNumber / 100, muted: false });
    show();
  });
  if (channel === 'se') {
    // 決めた音量の試し鳴らし
    slider.addEventListener('change', () =>
      sound.play({ kind: 'hit', type: 'topspin', power: 0.6, level: 0.7, pan: 0 }),
    );
  }
  show();
  return root;
}

// 設定画面の、音の欄
export function createSoundPanel(sound: Sound): HTMLElement {
  const root = document.createElement('section');
  root.className = 'sound';
  root.innerHTML = '<h2>音</h2><ul></ul>';
  root.querySelector('ul')!.append(
    createRow(sound, 'bgm', 'BGM', '画面や試合で流れる曲'),
    createRow(sound, 'se', 'SE', '打球や拍手などの音'),
  );
  return root;
}
