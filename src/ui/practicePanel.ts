import { MAX_LEVEL, MIN_LEVEL, SHOT_TYPES, type ShotType } from '../core/shots';
import { SHOT_COLORS } from '../render/style';
import { SHOT_LABELS } from './labels';

export type CameraMode = 'behind' | 'side';

export type PanelState = {
  shot: ShotType;
  level: number;
  camera: CameraMode;
  keepTrails: boolean;
};

export type ShotResult = { speedKmh: number; bounceHeight: number; bounceDistance: number };

export class PracticePanel {
  constructor(
    private readonly root: HTMLElement,
    private readonly state: PanelState,
    private readonly onChange: () => void,
    onClose: () => void,
  ) {
    root.innerHTML = `
      <h1>弾道の確認</h1>
      <div class="shots">
        ${SHOT_TYPES.map(
          (type, i) => `
          <button type="button" data-shot="${type}" style="--color: ${SHOT_COLORS[type]}">
            <kbd>${i + 1}</kbd>${SHOT_LABELS[type]}
          </button>`,
        ).join('')}
      </div>
      <label>レベル <output></output>
        <input type="range" name="level" min="${MIN_LEVEL}" max="${MAX_LEVEL}" />
      </label>
      <label class="check"><input type="checkbox" name="side" />横から見る</label>
      <label class="check"><input type="checkbox" name="keep" />弾道を残して比べる</label>
      <dl>
        <dt>初速</dt><dd data-result="speed">-</dd>
        <dt>跳ねる高さ</dt><dd data-result="height">-</dd>
        <dt>2バウンド目まで</dt><dd data-result="distance">-</dd>
      </dl>
      <p>コートをクリックした場所へ打つ。<kbd>1</kbd>〜<kbd>7</kbd>で球種を変更。</p>
      <button type="button" class="close">最初の画面へ</button>
    `;

    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-shot]')) {
      button.addEventListener('click', () => this.update({ shot: button.dataset.shot as ShotType }));
    }
    this.find('.close').addEventListener('click', onClose);
    const level = this.input('level');
    level.addEventListener('input', () => this.update({ level: level.valueAsNumber }));
    const side = this.input('side');
    side.addEventListener('change', () => this.update({ camera: side.checked ? 'side' : 'behind' }));
    const keep = this.input('keep');
    keep.addEventListener('change', () => this.update({ keepTrails: keep.checked }));
    this.render();
  }

  update(change: Partial<PanelState>): void {
    Object.assign(this.state, change);
    this.render();
    this.onChange();
  }

  showResult({ speedKmh, bounceHeight, bounceDistance }: ShotResult): void {
    this.find('[data-result=speed]').textContent = `${speedKmh.toFixed(0)} km/h`;
    this.find('[data-result=height]').textContent = `${bounceHeight.toFixed(2)} m`;
    this.find('[data-result=distance]').textContent = `${bounceDistance.toFixed(1)} m`;
  }

  private render(): void {
    const { shot, level, camera, keepTrails } = this.state;
    for (const button of this.root.querySelectorAll<HTMLButtonElement>('[data-shot]')) {
      button.setAttribute('aria-pressed', String(button.dataset.shot === shot));
    }
    this.find('output').textContent = String(level);
    this.input('level').value = String(level);
    this.input('side').checked = camera === 'side';
    this.input('keep').checked = keepTrails;
  }

  private find(selector: string): HTMLElement {
    return this.root.querySelector<HTMLElement>(selector)!;
  }

  private input(name: string): HTMLInputElement {
    return this.root.querySelector<HTMLInputElement>(`input[name=${name}]`)!;
  }
}
