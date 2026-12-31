import type { Sound } from './sound';

// 全画面に共通の、消音と音量の操作
export function createSoundPanel(sound: Sound): HTMLElement {
  const root = document.createElement('div');
  root.id = 'sound';
  root.innerHTML = `
    <button type="button"></button>
    <input type="range" min="0" max="100" aria-label="音量" />
  `;
  const button = root.querySelector('button')!;
  const slider = root.querySelector('input')!;

  const show = () => {
    const { volume, muted } = sound.settings;
    button.textContent = muted ? '音を出す' : '音を消す';
    slider.value = String(Math.round(volume * 100));
    root.classList.toggle('muted', muted);
  };
  // 試合中のスペースで押されるのを防ぐ、マウスで押したときの選択の抑止
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', () => {
    sound.change({ muted: !sound.settings.muted });
    show();
  });
  slider.addEventListener('input', () => {
    sound.change({ volume: slider.valueAsNumber / 100, muted: false });
    show();
  });
  // 決めた音量の試し鳴らし
  slider.addEventListener('change', () => sound.play({ kind: 'hit', type: 'topspin', power: 0.6, level: 0.7, pan: 0 }));
  show();
  return root;
}
