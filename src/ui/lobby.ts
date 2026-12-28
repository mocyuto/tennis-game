import type { Side } from '../core/score';
import { WAIT_MS } from '../net/protocol';
import { titleHtml } from './menu';

type Handlers = { onCreate: () => void; onJoin: (code: string) => void; onLeave: () => void };

const minutes = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

// 友だちとの対戦の、部屋の入口と待ち合わせの画面
export class Lobby {
  private timer = 0;
  // 打ち間違えたときに直せるように残す、入力した合言葉
  private typed = '';

  constructor(
    private readonly root: HTMLElement,
    private readonly handlers: Handlers,
  ) {}

  showEntry(error = ''): void {
    this.open('', `
      ${titleHtml('友だちと対戦')}
      <div class="panels">
        <section class="notice" ${error ? '' : 'hidden'}><p class="error" role="alert"></p></section>
        <section>
          <h2>部屋を作る</h2>
          <p>6文字の合言葉が出ます。相手に伝えて、参加を待ちます。</p>
          <div class="enter"><button type="button" class="create">部屋を作る</button></div>
        </section>
        <section>
          <h2>相手の部屋に入る</h2>
          <form class="enter">
            <input aria-label="合言葉" placeholder="合言葉" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false" required />
            <button>参加する</button>
          </form>
        </section>
      </div>`);
    this.find('.error').textContent = error;
    const input = this.find<HTMLInputElement>('input');
    input.value = this.typed;
    this.find('.create').onclick = () => {
      this.lock('.create');
      this.handlers.onCreate();
    };
    this.find('form').onsubmit = (event) => {
      event.preventDefault();
      this.lock('form button');
      // 全角の入力にも対応
      this.typed = input.value.normalize('NFKC').trim().toUpperCase();
      this.handlers.onJoin(this.typed);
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

  // 接続確認用。試合を始められるようになるまでの表示
  showMatched(): void {
    this.typed = '';
    this.open('', `
      ${titleHtml('相手が来た！')}
      <div class="panels">
        <section>
          <h2>2人の操作</h2>
          <dl><dt>あなた</dt><dd class="side0">-</dd><dt>相手</dt><dd class="side1">-</dd></dl>
          <p>WASDで移動、マウスを左右に動かして狙い、クリックか1〜5で球種。</p>
        </section>
      </div>
      <div class="more"><button type="button" class="leave">やめる</button></div>`);
    this.find('.leave').onclick = this.handlers.onLeave;
  }

  // 0が自分
  showInput(side: Side, text: string): void {
    this.find(`.side${side}`).textContent = text;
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
    for (const button of this.root.querySelectorAll('button')) button.disabled = true;
    this.find(pressed).textContent = '接続しています';
    this.find('.notice').hidden = true;
  }

  private open(name: string, html: string): void {
    clearInterval(this.timer);
    this.root.innerHTML = `<div class="card ${name}">${html}</div>`;
    this.root.scrollTop = 0;
    // 自動で切り替わる画面の読み上げ
    const title = this.find('h1');
    title.tabIndex = -1;
    title.focus();
  }
}
