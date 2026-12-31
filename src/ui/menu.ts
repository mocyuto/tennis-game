import { BALLS, GOAL, STAGES, type Practice } from '../core/practice';
import { xpToNext, type Progress } from '../core/progress';
import { MAX_LEVEL, MIN_LEVEL, SHOT_TYPES, type ShotType } from '../core/shots';
import type { Score } from '../core/score';
import { POINTS_PER_LEVEL, isUnlocked, shotStage } from '../core/skills';
import { TOUCH } from '../input/device';
import { SHOT_COLORS } from '../render/style';
import { SHOT_LABELS, STAGE_TIPS } from './labels';
import { shotStageHtml } from './shotStage';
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
  <dt>移動</dt><dd>画面の左側に指を置いて動かす</dd>
  <dt>打つ</dt><dd>右下の球種を押す</dd>
  <dt>コース</dt><dd>球種を押したまま、指を左右にずらす</dd>
  <dt>深さ</dt><dd>短く押すと浅く、長く押すほど深い</dd>`;

// 1文字ずつ傾けた見出し
export const titleHtml = (text: string): string =>
  `<h1 class="title" aria-label="${text}">${[...text].map((c) => `<span aria-hidden="true">${c}</span>`).join('')}</h1>`;

function levelBar({ level, xp }: Progress): string {
  const max = level >= MAX_LEVEL;
  const need = xpToNext(level);
  return `
    <div class="level"><strong>Lv${level}</strong>
      <span>${max ? '最大レベル' : `次のレベルまで ${need - xp}`}</span></div>
    <progress max="${need}" value="${max ? need : xp}"></progress>`;
}

type Result = {
  // 加算前の経験値とスキル
  before: Progress;
  progress: Progress;
  gained: number;
  saved: boolean;
};

const growth = ({ before, progress, gained, saved }: Result): string => {
  const levelsUp = progress.level - before.level;
  return `
    ${levelsUp > 0 ? `<p class="up">レベルが${progress.level}に上がり、スキルポイントを${levelsUp * POINTS_PER_LEVEL}得ました</p>` : ''}
    ${gained > 0 ? `<p>経験値 +${gained}</p>` : ''}
    ${levelBar(progress)}
    ${saved ? '' : '<p class="error">このブラウザには保存できないため、ページを閉じると元に戻ります。</p>'}`;
};

// 練習でポイントが入った球種と、段階の変化
const shotGrowth = ({ before, progress }: Result, { points }: Practice): string =>
  SHOT_TYPES.filter((type) => points[type])
    .map((type) => {
      const stage = shotStage(type, progress.skills);
      const learned = !isUnlocked(type, before.skills) && isUnlocked(type, progress.skills);
      const up = stage > shotStage(type, before.skills);
      return `
        <li class="shot" style="--color: ${SHOT_COLORS[type]}">
          <span>${SHOT_LABELS[type]} +${points[type]}
            ${up ? `<small class="up">${stage}段階に上がりました${learned ? '。試合で使えます' : ''}</small>` : ''}</span>
          <span class="growth">${shotStageHtml(type, progress.skills)}</span></li>`;
    })
    .join('');

// 開始画面、CPU戦の相手選び、練習の一覧、設定、結果画面
export class Menu {
  constructor(
    private readonly root: HTMLElement,
    private readonly onCpu: () => void,
    private readonly onStart: (opponentLevel: number) => void,
    private readonly onPractice: (shot: ShotType) => void,
    private readonly onStages: () => void,
    private readonly onDress: () => void,
    private readonly onSettings: () => void,
    private readonly onBack: () => void,
    private readonly onSkills: (progress: Progress) => boolean,
    private readonly surfacePicker: () => HTMLElement,
    // 対戦できない環境ではnull
    private readonly onFriend: (() => void) | null,
  ) {}

  hide(): void {
    this.root.hidden = true;
  }

  showStart(): void {
    this.open(`
      ${titleHtml(TITLE)}
      <div class="panels">
        <div class="modes">
          <button type="button" class="cpu">CPU戦<small>相手のレベルを選んで試合をする</small></button>
          ${this.onFriend ? '<button type="button" class="friend">オンライン対戦<small>離れた場所にいる友だちと試合をする</small></button>' : ''}
          <button type="button" class="stages">練習<small>球種を選んで試し打ちをする</small></button>
        </div>
        <section>
          <h2>操作</h2>
          <dl>${TOUCH ? TOUCHES : KEYS}</dl>
          <p>球が届く前に押しておくと、足元の輪に入ったところで打ちます。輪が白いとき（止まっているとき）はミスしにくく、オレンジのときはミスしやすくなります。止まって打つには、球の少し手前で${TOUCH ? '指' : 'キー'}を離します。間に合わないときはスライスが安全です。フラットを覚えると、高く弾んだ球を${TOUCH ? '' : 'スペースで'}速く打ち込めます。頭より高い球は、トップスピンかフラットで打つとスマッシュになります。</p>
          <p>試合では、打ったり走ったりするたびに体力が減ります。残りは足元の弧と得点板に出ます。半分を切ってオレンジになると、足が遅くなり、ミスも増えます。ロブは体力をあまり使いません。</p>
        </section>
      </div>
      <div class="more">
        <button type="button" class="dress">キャラクター</button>
        <button type="button" class="settings">設定</button>
      </div>
    `);
    this.root.querySelector('.cpu')!.addEventListener('click', this.onCpu);
    this.root.querySelector('.dress')!.addEventListener('click', this.onDress);
    this.root.querySelector('.settings')!.addEventListener('click', this.onSettings);
    if (this.onFriend) this.root.querySelector('.friend')!.addEventListener('click', this.onFriend);
  }

  showCpu(progress: Progress): void {
    this.open(`
      <h1>CPU戦</h1>
      <div class="panels">
        <section>
          ${levelBar(progress)}
        </section>
        <section><div class="court-slot"></div></section>
        <section>
          <h2>相手を選ぶ（3ゲーム先取）</h2>
          ${this.opponentButtons(progress.level)}
        </section>
        <div class="skill-slot"></div>
      </div>
      <div class="more"><button type="button" class="back">最初の画面へ</button></div>
    `, progress);
  }

  showStages(progress: Progress): void {
    this.open(`
      <h1>練習</h1>
      <div class="panels">
        <section>
          ${levelBar(progress)}
        </section>
        <section><div class="court-slot"></div></section>
        <section>
          <h2>球種を選ぶ</h2>
          <ul class="stage-list">${STAGES.map(({ shot }) => `
            <li><button type="button" data-shot="${shot}" style="--color: ${SHOT_COLORS[shot]}">
              <span>${SHOT_LABELS[shot]}<small>${STAGE_TIPS[shot].goal}</small></span>
              <span class="growth">${shotStageHtml(shot, progress.skills)}</span></button></li>`).join('')}
          </ul>
          <p>${BALLS}球のうち${GOAL}球が枠に入ればクリアです。打った球種のポイントは、選んだ球種で枠に入ると2、それ以外でもコートに入れば1増えます。ポイントがたまると段階が上がり、試合でもミスが減ります。覚えていない球種は、1段階になると試合で使えます。</p>
        </section>
      </div>
      <div class="more"><button type="button" class="back">最初の画面へ</button></div>
    `, progress);
  }

  showSettings(...panels: HTMLElement[]): void {
    this.open(`
      <h1>設定</h1>
      <div class="panels"></div>
      <div class="more"><button type="button" class="back">最初の画面へ</button></div>
    `);
    this.root.querySelector('.panels')!.append(...panels);
  }

  showPracticeResult(result: Result, practice: Practice, cleared: boolean): void {
    const { progress } = result;
    const { results, stage } = practice;
    const hits = results.filter((verdict) => verdict === 'success').length;
    this.open(`
      <h1>${cleared ? 'クリア' : '残念'}　${hits} / ${BALLS}</h1>
      <div class="panels">
        <section>
          ${growth(result)}
          <ul class="stage-list">${shotGrowth(result, practice)}</ul>
        </section>
        <section>
          <h2>${SHOT_LABELS[stage.shot]}の練習</h2>
          <div class="again">
            <button type="button" data-shot="${stage.shot}">もう一度</button>
            <button type="button" class="stages">ほかの球種</button>
          </div>
        </section>
        <div class="skill-slot"></div>
      </div>
      <div class="more"><button type="button" class="back">最初の画面へ</button></div>
    `, progress);
  }

  // unlockedは、この試合で選べるようになった服装の名前
  showResult(result: Result & { won: boolean; score: Score; unlocked: string[] }): void {
    const { won, score, progress, unlocked } = result;
    this.open(`
      <h1>${won ? '勝ち' : '負け'}　${score.games[0]} - ${score.games[1]}</h1>
      <div class="panels">
        <section>
          ${unlocked.length > 0 ? `<p class="up">${unlocked.join('と')}を選べるようになりました。最初の画面の「キャラクター」で着替えられます</p>` : ''}
          ${growth(result)}
        </section>
        <section>
          <h2>次の試合</h2>
          <div class="court-slot"></div>
          ${this.opponentButtons(progress.level)}
        </section>
        <div class="skill-slot"></div>
      </div>
      <div class="more"><button type="button" class="back">最初の画面へ</button></div>
    `, progress);
  }

  private opponentButtons(level: number): string {
    return `<div class="opponents">${OPPONENTS.map(({ offset, label }) => {
      const opponent = level + offset;
      const valid = opponent >= MIN_LEVEL && opponent <= MAX_LEVEL;
      return `<button type="button" data-level="${opponent}" ${valid ? '' : 'disabled'}>
        ${label}<small>${valid ? `Lv${opponent}` : '-'}</small></button>`;
    }).join('')}</div>`;
  }

  private open(html: string, progress?: Progress): void {
    this.root.innerHTML = `<div class="card">${html}</div>`;
    if (progress) {
      this.root
        .querySelector('.skill-slot')
        ?.replaceWith(createSkillPanel(progress.level, progress.skills, (skills) => this.onSkills({ ...progress, skills })));
    }
    this.root.querySelector('.court-slot')?.replaceWith(this.surfacePicker());
    this.root.hidden = false;
    this.root.scrollTop = 0;
    for (const button of this.root.querySelectorAll<HTMLButtonElement>('[data-level]')) {
      button.addEventListener('click', () => this.onStart(Number(button.dataset.level)));
    }
    for (const button of this.root.querySelectorAll<HTMLButtonElement>('[data-shot]')) {
      button.addEventListener('click', () => this.onPractice(button.dataset.shot as ShotType));
    }
    this.root.querySelector('.stages')?.addEventListener('click', this.onStages);
    this.root.querySelector('.back')?.addEventListener('click', this.onBack);
  }
}
