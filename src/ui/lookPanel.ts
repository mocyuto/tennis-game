import { LOOK_PARTS, LOOK_PART_NAMES, choicesOf, isOpen, parseLook, type Look, type LookPart } from '../render/look';

type Handlers = {
  onChange: (look: Look) => void;
  onRandom: () => void;
  onClose: () => void;
};

function choiceButtons(part: LookPart): string {
  return choicesOf(part)
    .map(
      ([name, { label, color }]) => `
        <label class="${color ? 'swatch' : 'choice'}" title="${label}">
          <input type="radio" name="${part}" value="${name}" aria-label="${label}" />
          <span ${color ? `style="background: ${color}"` : ''}>${color ? '' : label}</span>
        </label>`,
    )
    .join('');
}

// 解放前の項目と、その条件
const lockNotes = (part: LookPart, beaten: number): string =>
  choicesOf(part)
    .filter(([, choice]) => !isOpen(choice, beaten))
    .map(([, { label, unlock }]) => `<li>${label}は、Lv${unlock}以上のCPUに勝つと選べます</li>`)
    .join('');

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
          (part) => `<fieldset><legend>${LOOK_PARTS[part].label}</legend>${choiceButtons(part)}<ul class="locks" id="${part}-locks"></ul></fieldset>`,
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

  // 解放した項目だけを選べる状態にする
  unlock(beaten: number): void {
    for (const part of LOOK_PART_NAMES) {
      this.root.querySelector(`#${part}-locks`)!.innerHTML = lockNotes(part, beaten);
      for (const [name, choice] of choicesOf(part)) this.input(part, name).disabled = !isOpen(choice, beaten);
    }
  }

  show(look: Look, saved: boolean): void {
    for (const part of LOOK_PART_NAMES) this.input(part, look[part]).checked = true;
    this.root.querySelector<HTMLElement>('.error')!.hidden = saved;
  }

  private input(part: LookPart, name: string): HTMLInputElement {
    return this.root.querySelector<HTMLInputElement>(`input[name="${part}"][value="${name}"]`)!;
  }
}
