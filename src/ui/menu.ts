import { xpToNext, type Progress } from '../core/progress';
import { MAX_LEVEL, MIN_LEVEL, SHOTS, SHOT_TYPES, isUnlocked, type ShotType } from '../core/shots';
import type { Score } from '../core/score';
import { SHOT_COLORS } from '../render/style';
import { SHOT_LABELS } from './labels';

const TITLE = 'テニスゲーム';

const OPPONENTS = [
  { offset: -1, label: '1低い相手' },
  { offset: 0, label: '同じ相手' },
  { offset: 1, label: '1高い相手' },
];

function levelBar({ level, xp }: Progress): string {
  const max = level >= MAX_LEVEL;
  const need = xpToNext(level);
  return `
    <div class="level"><strong>Lv${level}</strong>
      <span>${max ? '最大レベル' : `次のレベルまで ${need - xp}`}</span></div>
    <progress max="${need}" value="${max ? need : xp}"></progress>`;
}

const chip = (type: ShotType, level: number) => `
  <li style="--color: ${SHOT_COLORS[type]}" class="${isUnlocked(type, level) ? '' : 'locked'}">
    ${SHOT_LABELS[type]}<kbd>${isUnlocked(type, level) ? '習得済み' : `Lv${SHOTS[type].unlockLevel}`}</kbd>
  </li>`;

// 開始画面と結果画面
export class Menu {
  constructor(
    private readonly root: HTMLElement,
    private readonly onStart: (opponentLevel: number) => void,
    private readonly onPractice: () => void,
    private readonly onDress: () => void,
    private readonly onBack: () => void,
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
          <ul class="shots">${SHOT_TYPES.map((type) => chip(type, level)).join('')}</ul>
        </section>
        <section>
          <h2>CPUと試合（3ゲーム先取）</h2>
          ${this.opponentButtons(level)}
        </section>
        <section>
          <h2>操作</h2>
          <dl>
            <dt>移動</dt><dd><kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd></dd>
            <dt>コース</dt><dd>マウスを左右に動かす</dd>
            <dt>打つ</dt><dd>クリック、または <kbd>1</kbd>〜<kbd>4</kbd></dd>
            <dt>深さ</dt><dd>短く押すと浅く、長く押すほど深い</dd>
          </dl>
          <p>球が届く前に押しておくと、足元の輪に入ったところで打ちます。輪が白いとき（止まっているとき）はミスしにくく、オレンジのときはミスしやすくなります。止まって打つには、球の少し手前でキーを離します。間に合わないときはスライスが安全です。</p>
        </section>
      </div>
      <div class="more">
        <button type="button" class="dress">キャラクター</button>
        <button type="button" class="practice">弾道の確認</button>
      </div>
    `);
    this.root.querySelector('.dress')!.addEventListener('click', this.onDress);
    this.root.querySelector('.practice')!.addEventListener('click', this.onPractice);
  }

  showResult(result: {
    won: boolean;
    score: Score;
    progress: Progress;
    gained: number;
    levelsUp: number;
    unlocked: ShotType[];
    saved: boolean;
  }): void {
    const { won, score, progress, gained, levelsUp, unlocked, saved } = result;
    this.open(`
      <h1>${won ? '勝ち' : '負け'}　${score.games[0]} - ${score.games[1]}</h1>
      <div class="panels">
        <section>
          ${levelsUp > 0 ? `<p class="up">レベルが${progress.level}に上がりました</p>` : ''}
          ${unlocked.length > 0 ? `<p class="up">新しい球種: ${unlocked.map((t) => SHOT_LABELS[t]).join('、')}</p>` : ''}
          ${gained > 0 ? `<p>経験値 +${gained}</p>` : ''}
          ${levelBar(progress)}
          ${saved ? '' : '<p class="error">このブラウザには保存できないため、閉じるとレベルが元に戻ります。</p>'}
        </section>
        <section>
          <h2>次の試合</h2>
          ${this.opponentButtons(progress.level)}
        </section>
      </div>
      <div class="more"><button type="button" class="back">最初の画面へ</button></div>
    `);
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

  private open(html: string): void {
    this.root.innerHTML = `<div class="card">${html}</div>`;
    this.root.hidden = false;
    for (const button of this.root.querySelectorAll<HTMLButtonElement>('[data-level]')) {
      button.addEventListener('click', () => this.onStart(Number(button.dataset.level)));
    }
  }
}
