import { SHOTS, SHOT_TYPES, type ShotType } from '../core/shots';
import { MAX_STAGE } from '../core/skills';
import { TOUCH } from '../input/device';
import { SHOT_COLORS } from '../render/style';
import { SHOT_LABELS } from './labels';

export type CameraMode = 'behind' | 'side';

export type PanelState = {
  shot: ShotType;
  power: number;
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
      <label><span class="stage-name"></span>の段階 <output></output>
        <input type="range" name="power" min="0" max="${MAX_STAGE}" />
      </label>
      <label class="check"><input type="checkbox" name="side" />横から見る</label>
      <label class="check"><input type="checkbox" name="keep" />弾道を残して比べる</label>
      <dl>
        <dt>初速</dt><dd data-result="speed">-</dd>
        <dt>跳ねる高さ</dt><dd data-result="height">-</dd>
        <dt>2バウンド目まで</dt><dd data-result="distance">-</dd>
      </dl>
      <p>${TOUCH ? 'コートをタップした場所へ打つ。' : `コートをクリックした場所へ打つ。<kbd>1</kbd>〜<kbd>${SHOT_TYPES.length}</kbd>で球種を変更。`}フラットの打点は高さ1.5 m、ほかのストロークは0.9 m。</p>
      <button type="button" class="close">最初の画面へ</button>
    `;

    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-shot]')) {
      button.addEventListener('click', () => this.update({ shot: button.dataset.shot as ShotType }));
    }
    this.find('.close').addEventListener('click', onClose);
    const power = this.input('power');
    power.addEventListener('input', () => this.update({ power: power.valueAsNumber }));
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
    const { shot, power, camera, keepTrails } = this.state;
    for (const button of this.root.querySelectorAll<HTMLButtonElement>('[data-shot]')) {
      button.setAttribute('aria-pressed', String(button.dataset.shot === shot));
    }
    this.find('.stage-name').textContent = SHOTS[shot].serve ? '球威' : 'フォアハンド・バックハンド';
    this.find('output').textContent = String(power);
    this.input('power').value = String(power);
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
