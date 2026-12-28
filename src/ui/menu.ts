import { xpToNext, type Progress } from '../core/progress';
import { MAX_LEVEL, MIN_LEVEL } from '../core/shots';
import type { Score } from '../core/score';
import { POINTS_PER_LEVEL } from '../core/skills';
import { TOUCH } from '../input/device';
import { createSkillPanel } from './skillPanel';

const TITLE = 'テニスゲーム';

const OPPONENTS = [
  { offset: -1, label: '1低い相手' },
  { offset: 0, label: '同じ相手' },
  { offset: 1, label: '1高い相手' },
];

const KEYS = `
  <dt>移動</dt><dd><kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd></dd>
  <dt>コース</dt><dd>マウスを左右に動かす</dd>
  <dt>打つ</dt><dd>クリック、<kbd>スペース</kbd>、または <kbd>1</kbd>〜<kbd>5</kbd></dd>
  <dt>深さ</dt><dd>短く押すと浅く、長く押すほど深い</dd>`;

const TOUCHES = `
  <dt>画面</dt><dd>横向きで遊ぶ</dd>
  <dt>移動</dt><dd>画面の左側に指を置いて動かす</dd>
  <dt>打つ</dt><dd>右下の球種を押す</dd>
  <dt>コース</dt><dd>球種を押したまま、指を左右にずらす</dd>
  <dt>深さ</dt><dd>短く押すと浅く、長く押すほど深い</dd>`;

function levelBar({ level, xp }: Progress): string {
  const max = level >= MAX_LEVEL;
  const need = xpToNext(level);
  return `
    <div class="level"><strong>Lv${level}</strong>
      <span>${max ? '最大レベル' : `次のレベルまで ${need - xp}`}</span></div>
    <progress max="${need}" value="${max ? need : xp}"></progress>`;
}

// 開始画面と結果画面
export class Menu {
  constructor(
    private readonly root: HTMLElement,
    private readonly onStart: (opponentLevel: number) => void,
    private readonly onPractice: () => void,
    private readonly onDress: () => void,
    private readonly onBack: () => void,
    private readonly onSkills: (progress: Progress) => boolean,
  ) {}

  hide(): void {
    this.root.hidden = true;
  }

  showStart(progress: Progress): void {
    const { level } = progress;
    this.open(`
      <h1 class="title" aria-label="${TITLE}">${[...TITLE].map((c) => `<span aria-hidden="true">${c}</span>`).join('')}</h1>
      <div class="panels">
        <section>
          ${levelBar(progress)}
        </section>
        <section>
          <h2>CPUと試合（3ゲーム先取）</h2>
          ${this.opponentButtons(level)}
        </section>
        <div class="skill-slot"></div>
        <section>
          <h2>操作</h2>
          <dl>${TOUCH ? TOUCHES : KEYS}</dl>
          <p>球が届く前に押しておくと、足元の輪に入ったところで打ちます。輪が白いとき（止まっているとき）はミスしにくく、オレンジのときはミスしやすくなります。止まって打つには、球の少し手前で${TOUCH ? '指' : 'キー'}を離します。間に合わないときはスライスが安全です。フラットを覚えると、高く弾んだ球を${TOUCH ? '' : 'スペースで'}速く打ち込めます。</p>
        </section>
      </div>
      <div class="more">
        <button type="button" class="dress">キャラクター</button>
        <button type="button" class="practice">弾道の確認</button>
      </div>
    `, progress);
    this.root.querySelector('.dress')!.addEventListener('click', this.onDress);
    this.root.querySelector('.practice')!.addEventListener('click', this.onPractice);
  }

  showResult(result: {
    won: boolean;
    score: Score;
    progress: Progress;
    gained: number;
    levelsUp: number;
    saved: boolean;
  }): void {
    const { won, score, progress, gained, levelsUp, saved } = result;
    this.open(`
      <h1>${won ? '勝ち' : '負け'}　${score.games[0]} - ${score.games[1]}</h1>
      <div class="panels">
        <section>
          ${levelsUp > 0 ? `<p class="up">レベルが${progress.level}に上がり、スキルポイントを${levelsUp * POINTS_PER_LEVEL}得ました</p>` : ''}
          ${gained > 0 ? `<p>経験値 +${gained}</p>` : ''}
          ${levelBar(progress)}
          ${saved ? '' : '<p class="error">このブラウザには保存できないため、閉じるとレベルが元に戻ります。</p>'}
        </section>
        <section>
          <h2>次の試合</h2>
          ${this.opponentButtons(progress.level)}
        </section>
        <div class="skill-slot"></div>
      </div>
      <div class="more"><button type="button" class="back">最初の画面へ</button></div>
    `, progress);
    this.root.querySelector('.back')!.addEventListener('click', this.onBack);
  }

  private opponentButtons(level: number): string {
    return `<div class="opponents">${OPPONENTS.map(({ offset, label }) => {
      const opponent = level + offset;
      const valid = opponent >= MIN_LEVEL && opponent <= MAX_LEVEL;
      return `<button type="button" data-level="${opponent}" ${valid ? '' : 'disabled'}>
        ${label}<small>${valid ? `Lv${opponent}` : '-'}</small></button>`;
    }).join('')}</div>`;
  }

  private open(html: string, progress: Progress): void {
    this.root.innerHTML = `<div class="card">${html}</div>`;
    this.root.querySelector('.skill-slot')!.replaceWith(createSkillPanel(progress, this.onSkills));
    this.root.hidden = false;
    for (const button of this.root.querySelectorAll<HTMLButtonElement>('[data-level]')) {
      button.addEventListener('click', () => this.onStart(Number(button.dataset.level)));
    }
  }
}
