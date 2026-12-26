import { LOOK_PARTS, LOOK_PART_NAMES, parseLook, type Look, type LookPart } from '../render/look';

type Handlers = {
  onChange: (look: Look) => void;
  onRandom: () => void;
  onClose: () => void;
};

function choiceButtons(part: LookPart): string {
  return Object.entries(LOOK_PARTS[part].choices)
    .map(
      ([name, { label, color }]) => `
        <label class="${color ? 'swatch' : 'choice'}" title="${label}">
          <input type="radio" name="${part}" value="${name}" aria-label="${label}" />
          <span ${color ? `style="background: ${color}"` : ''}>${color ? '' : label}</span>
        </label>`,
    )
    .join('');
}

// キャラクターの組み合わせを選ぶ欄
export class LookPanel {
  constructor(
    private readonly root: HTMLElement,
    { onChange, onRandom, onClose }: Handlers,
  ) {
    root.innerHTML = `
      <h1>キャラクター</h1>
      <form>
        ${LOOK_PART_NAMES.map(
          (part) => `<fieldset><legend>${LOOK_PARTS[part].label}</legend>${choiceButtons(part)}</fieldset>`,
        ).join('')}
      </form>
      <label class="check"><input type="checkbox" class="back-view" />後ろから見る</label>
      <label class="check"><input type="checkbox" class="moves" />動きを見る</label>
      <p class="error" hidden>このブラウザには保存できないため、ページを閉じると元に戻ります。</p>
      <div class="actions">
        <button type="button" class="random">おまかせ</button>
        <button type="button" class="close">決定</button>
      </div>
    `;
    const form = root.querySelector('form')!;
    form.addEventListener('change', () => {
      const look = parseLook(Object.fromEntries(new FormData(form)));
      if (look) onChange(look);
    });
    root.querySelector('.random')!.addEventListener('click', onRandom);
    root.querySelector('.close')!.addEventListener('click', onClose);
  }

  get backView(): boolean {
    return this.root.querySelector<HTMLInputElement>('.back-view')!.checked;
  }

  get showsMoves(): boolean {
    return this.root.querySelector<HTMLInputElement>('.moves')!.checked;
  }

  focus(): void {
    this.root.querySelector<HTMLInputElement>('form input:checked')!.focus();
  }

  show(look: Look, saved: boolean): void {
    for (const part of LOOK_PART_NAMES) {
      const selector = `input[name="${part}"][value="${look[part]}"]`;
      this.root.querySelector<HTMLInputElement>(selector)!.checked = true;
    }
    this.root.querySelector<HTMLElement>('.error')!.hidden = saved;
  }
}
