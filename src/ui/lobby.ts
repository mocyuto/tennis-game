import { GAMES_TO_WIN, TIEBREAK_POINTS, type Score } from '../core/score';
import { MAX_LEVEL, MIN_LEVEL } from '../core/shots';
import { WAIT_MS } from '../net/protocol';
import { titleHtml } from './menu';

type Handlers = {
  onCreate: (level: number, tiebreak: boolean) => void;
  onJoin: (code: string) => void;
  onLeave: () => void;
  onAgain: () => void;
  onBack: () => void;
};

const BACK = '<div class="more"><button type="button" class="back">最初の画面へ</button></div>';
const LEVELS = Array.from({ length: MAX_LEVEL - MIN_LEVEL + 1 }, (_, i) => MIN_LEVEL + i);

const minutes = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

// 友だちとの対戦の、部屋の入口、待ち合わせ、結果の画面
export class Lobby {
  private timer = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly handlers: Handlers,
  ) {}

  // codeは、打ち間違えたときに直せるように残す合言葉
  showEntry(level: number, error: string, code: string): void {
    this.open('', `
      ${titleHtml('友だちと対戦')}
      <div class="panels">
        <section class="notice" ${error ? '' : 'hidden'}><p class="error" role="alert"></p></section>
        <section>
          <h2>部屋を作る</h2>
          <p>6文字の合言葉が出ます。相手に伝えて、参加を待ちます。レベルとスキルは、2人とも同じになります。タイブレークは、${TIEBREAK_POINTS}ポイント先取の短い試合です。</p>
          <form class="enter create">
            <select name="format" aria-label="試合の形式">
              <option value="games">${GAMES_TO_WIN}ゲーム先取</option>
              <option value="tiebreak">タイブレーク</option>
            </select>
            <select name="level" aria-label="2人のレベル">${LEVELS.map(
              (value) => `<option value="${value}" ${value === level ? 'selected' : ''}>Lv${value}</option>`,
            ).join('')}</select>
            <button>部屋を作る</button>
          </form>
        </section>
        <section>
          <h2>相手の部屋に入る</h2>
          <form class="enter join">
            <input aria-label="合言葉" placeholder="合言葉" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false" required />
            <button>参加する</button>
          </form>
        </section>
      </div>
      ${BACK}`);
    this.find('.error').textContent = error;
    this.find('.back').onclick = this.handlers.onBack;
    const input = this.find<HTMLInputElement>('input');
    input.value = code;
    this.find('.create').onsubmit = (event) => {
      event.preventDefault();
      this.lock('.create button');
      const chosen = (name: string) => this.find<HTMLSelectElement>(`[name=${name}]`).value;
      this.handlers.onCreate(Number(chosen('level')), chosen('format') === 'tiebreak');
    };
    this.find('.join').onsubmit = (event) => {
      event.preventDefault();
      this.lock('.join button');
      // 全角の入力にも対応
      this.handlers.onJoin(input.value.normalize('NFKC').trim().toUpperCase());
    };
  }

  showWaiting(code: string): void {
    const letters = [...code];
    this.open('waiting', `
      ${titleHtml('対戦待ち')}
      <div class="panels">
        <section>
          <h2>合言葉</h2>
          <div class="code" role="img" aria-label="${letters.join(' ')}">${letters
            .map((letter, i) => `<span style="--i: ${i}">${letter}</span>`)
            .join('')}</div>
          <div class="tell">
            <p>この6文字を相手に伝えてください。</p>
            <button type="button" class="copy">コピー</button>
          </div>
        </section>
        <section>
          <h2 class="level">相手を待っています<span class="left"></span></h2>
          <div class="rally" aria-hidden="true">
            <i class="net"></i>
            <i class="lane"><i class="ball"></i></i>
            <span>あなた</span><span class="nobody">？</span>
          </div>
        </section>
      </div>
      <div class="more"><button type="button" class="leave">やめる</button></div>`);
    this.find('.leave').onclick = this.handlers.onLeave;
    this.find('.copy').onclick = () => void this.copy(code);

    const until = Date.now() + WAIT_MS;
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      this.find('.left').textContent = `あと ${minutes(seconds)}`;
    };
    tick();
    this.timer = window.setInterval(tick, 1000);
  }

  showResult(won: boolean, { tiebreak, points, games }: Score): void {
    const [own, rival] = tiebreak ? points : games;
    this.open('', `
      ${titleHtml(won ? '勝ち！' : '負け…')}
      <div class="panels">
        <section>
          <h2>友だちとの対戦</h2>
          <p class="games">${own} - ${rival}</p>
          <div class="enter"><button type="button" class="rematch">もう一度対戦する</button></div>
        </section>
      </div>
      ${BACK}`);
    this.find('.rematch').onclick = this.handlers.onAgain;
    this.find('.back').onclick = this.handlers.onBack;
  }

  hide(): void {
    clearInterval(this.timer);
  }

  private async copy(code: string): Promise<void> {
    const button = this.find('.copy');
    try {
      await navigator.clipboard.writeText(code);
      button.textContent = 'コピーしました';
    } catch {
      button.textContent = 'コピーできません';
    }
  }

  private find<T extends HTMLElement>(selector: string): T {
    return this.root.querySelector<T>(selector)!;
  }

  // 接続中の二重送信の防止
  private lock(pressed: string): void {
    for (const button of this.root.querySelectorAll<HTMLButtonElement>('.enter button')) button.disabled = true;
    this.find(pressed).textContent = '接続しています';
    this.find('.notice').hidden = true;
  }

  private open(name: string, html: string): void {
    clearInterval(this.timer);
    this.root.innerHTML = `<div class="card ${name}">${html}</div>`;
    this.root.hidden = false;
    this.root.scrollTop = 0;
    // 自動で切り替わる画面の読み上げ
    const title = this.find('h1');
    title.tabIndex = -1;
    title.focus();
  }
}
