import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FRIEND_LEVEL, evenSkills, type Skills } from '../core/skills';
import { DEFAULT_LOOK } from '../render/look';
import { createFriendMatch } from './hostedMatch';
import { CLOSE, WAIT_MS, toSnapshot, type ServerMessage } from './protocol';
import { enterRoom, type Entry } from './room';

const SKILLS: Skills = evenSkills(FRIEND_LEVEL);
const START: ServerMessage = {
  kind: 'start',
  look: DEFAULT_LOOK,
  skills: [SKILLS, SKILLS],
  state: toSnapshot(createFriendMatch([SKILLS, SKILLS])),
};

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  closedWith: (number | undefined)[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }

  close(code?: number): void {
    this.closedWith.push(code);
    this.readyState = 3;
  }

  // サーバーからの動き
  receive(message: unknown): void {
    this.readyState = 1;
    this.onopen?.();
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  cut(code = 1006): void {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

const ROOM: ServerMessage = { kind: 'room', code: 'QRSTUV' };
const WAIT: ServerMessage = { kind: 'wait', left: 60 };

const newPage = () => Object.assign(new EventTarget(), { hidden: false });
let page = newPage();
const last = () => FakeSocket.all.at(-1)!;

function enter(entry: Entry = { code: 'ABCDEF' }) {
  const calls = { messages: [] as string[], lost: 0, ends: [] as string[] };
  const room = enterRoom(
    entry,
    DEFAULT_LOOK,
    SKILLS,
    ({ kind }) => calls.messages.push(kind),
    () => calls.lost++,
    (reason) => calls.ends.push(reason),
  );
  return { room, calls };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('window', globalThis);
  page = newPage();
  vi.stubGlobal('document', page);
  FakeSocket.all = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('試合中の再接続', () => {
  it('切れたらすぐに、同じ合い鍵で部屋に戻る', () => {
    const { calls } = enter({ tiebreak: true, surface: 'clay' });
    const made = new URL(last().url);
    last().receive(ROOM);
    last().receive(START);
    last().cut();
    expect([FakeSocket.all.length, calls.lost, calls.ends]).toEqual([2, 1, []]);
    const back = new URL(last().url);
    expect([made.pathname, back.pathname]).toEqual(['/rooms', '/rooms/QRSTUV']);
    expect(made.searchParams.get('surface')).toBe('clay');
    expect(back.searchParams.get('key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(back.searchParams.get('key')).toBe(made.searchParams.get('key'));
    last().receive(START);
    expect(calls.messages).toEqual(['room', 'start', 'start']);
  });

  it('何も届かないまま5秒たったら、切れたとみなす', () => {
    const { calls } = enter();
    last().receive(START);
    vi.advanceTimersByTime(4_999);
    last().receive(WAIT);
    vi.advanceTimersByTime(4_999);
    expect(calls.lost).toBe(0);
    vi.advanceTimersByTime(1);
    expect([calls.lost, FakeSocket.all.length]).toEqual([1, 2]);
    // 「やめる」と区別できる切断
    expect(FakeSocket.all[0]!.closedWith).toEqual([CLOSE.retry]);
  });

  it('失敗したら3秒ごとに試し、1分で諦める', () => {
    const { calls } = enter();
    last().receive(START);
    last().cut();
    for (let i = 0; i < 40 && calls.ends.length === 0; i++) {
      last().cut(i === 3 ? CLOSE.busy : 1006);
      vi.advanceTimersByTime(3_000);
    }
    expect(FakeSocket.all.length).toBe(22);
    expect(calls.ends).toEqual(['再接続できませんでした。通信の状態を確認してください。']);
  });

  it('一度戻った後にまた切れても、1分間は試し続ける', () => {
    const { calls } = enter();
    last().receive(START);
    last().cut();
    vi.advanceTimersByTime(4_000);
    last().receive(START);
    for (let i = 0; i < 15; i++) {
      vi.advanceTimersByTime(4_000);
      last().receive(WAIT);
    }
    last().cut();
    last().cut();
    vi.advanceTimersByTime(3_000);
    expect([FakeSocket.all.length, calls.ends]).toEqual([4, []]);
  });

  it('画面を離れている間にやめたら、戻ってもつながない', () => {
    const { room } = enter();
    last().receive(START);
    page.hidden = true;
    last().cut();
    room.close();
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(FakeSocket.all.length).toBe(1);
  });

  it('画面を離れている間は、戻るまで再接続しない', () => {
    enter();
    last().receive(START);
    page.hidden = true;
    last().cut(CLOSE.silent);
    vi.advanceTimersByTime(30_000);
    expect(FakeSocket.all.length).toBe(1);
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(FakeSocket.all.length).toBe(2);
  });

  it('長く離れてから戻り、最初の接続に失敗しても、つなぎ直しを続ける', () => {
    const { calls } = enter();
    last().receive(START);
    page.hidden = true;
    last().cut();
    vi.advanceTimersByTime(90_000);
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    last().cut();
    vi.advanceTimersByTime(3_000);
    expect([FakeSocket.all.length, calls.ends]).toEqual([3, []]);
  });

  it.each([
    [CLOSE.left, '相手との接続が切れました。'],
    [CLOSE.timeUp, '30分たったため、試合を終わりました。'],
    [CLOSE.notFound, '切れている間に、部屋が閉じました。'],
    [CLOSE.invalid, 'ゲームが更新されました。ページを再読み込みしてください。'],
  ])('続けられない切断 %i では、つなぎ直さない', (code, reason) => {
    const { calls } = enter();
    last().receive(START);
    last().cut(code);
    expect([FakeSocket.all.length, calls.lost, calls.ends]).toEqual([1, 0, [reason]]);
  });

  it('再接続を待つ間にやめたら、もうつながない', () => {
    const { room, calls } = enter();
    last().receive(START);
    last().cut();
    last().cut();
    room.close();
    vi.advanceTimersByTime(120_000);
    expect([FakeSocket.all.length, calls.ends]).toEqual([2, []]);
  });

  it('読めないデータが届いたら、再読み込みを案内する', () => {
    const { calls } = enter();
    last().receive({ kind: 'new' });
    expect(calls.ends).toEqual(['ゲームが更新されました。ページを再読み込みしてください。']);
  });
});

describe('相手を待っている間の再接続', () => {
  const leave = () => {
    page.hidden = true;
    page.dispatchEvent(new Event('visibilitychange'));
  };
  const comeBack = () => {
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
  };

  it('何も届かなくても待ち続け、切れたら画面を離れていても同じ部屋に戻る', () => {
    const { calls } = enter({ tiebreak: false, surface: 'clay' });
    last().receive(ROOM);
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all.length).toBe(1);
    leave();
    last().cut();
    expect([FakeSocket.all.length, calls.lost, calls.ends]).toEqual([2, 1, []]);
    expect(new URL(last().url).pathname).toBe('/rooms/QRSTUV');
    last().receive(ROOM);
    expect(calls.messages).toEqual(['room', 'room']);
  });

  it('画面に戻ったら、切れたと分からなくてもつなぎ直す', () => {
    enter({ tiebreak: false, surface: 'clay' });
    last().receive(ROOM);
    leave();
    expect(FakeSocket.all.length).toBe(1);
    comeBack();
    expect([FakeSocket.all.length, FakeSocket.all[0]!.closedWith]).toEqual([2, [CLOSE.retry]]);
    last().receive(START);
    leave();
    comeBack();
    expect(FakeSocket.all.length).toBe(2);
  });

  it('試合が始まった後は、画面に戻っても、切れていなければつなぎ直さない', () => {
    enter({ tiebreak: false, surface: 'clay' });
    last().receive(ROOM);
    last().receive(START);
    leave();
    comeBack();
    expect(FakeSocket.all.length).toBe(1);
  });

  it('離れている間に5分以上つながらなくても、戻ったらすぐに試す', () => {
    const { calls } = enter({ tiebreak: false, surface: 'clay' });
    last().receive(ROOM);
    leave();
    last().cut();
    for (let i = 0; i < 200; i++) {
      last().cut();
      vi.advanceTimersByTime(3_000);
    }
    const tried = FakeSocket.all.length;
    expect([tried < 110, calls.ends]).toEqual([true, []]);
    comeBack();
    expect(FakeSocket.all.length).toBe(tried + 1);
    last().cut(CLOSE.notFound);
    expect(calls.ends).toEqual(['切れている間に、部屋が閉じました。']);
  });

  it('一度戻った後にまた切れても、5分間は試し続ける', () => {
    const { calls } = enter({ tiebreak: false, surface: 'clay' });
    last().receive(ROOM);
    last().cut();
    last().receive(ROOM);
    vi.advanceTimersByTime(WAIT_MS);
    last().cut();
    last().cut();
    vi.advanceTimersByTime(3_000);
    expect([FakeSocket.all.length, calls.ends]).toEqual([4, []]);
  });

  it('やめた後や、部屋が閉じた後は、画面に戻ってもつながない', () => {
    const { room } = enter({ tiebreak: false, surface: 'clay' });
    last().receive(ROOM);
    leave();
    room.close();
    comeBack();
    expect(FakeSocket.all.length).toBe(1);
    const { calls } = enter({ tiebreak: false, surface: 'clay' });
    last().receive(ROOM);
    leave();
    last().cut(CLOSE.expired);
    comeBack();
    expect([FakeSocket.all.length, calls.ends]).toEqual([2, ['5分以内に相手が来なかったため、部屋を閉じました。']]);
  });

  it('つながらなければ5分で諦める', () => {
    const { calls } = enter({ tiebreak: false, surface: 'clay' });
    last().receive(ROOM);
    last().cut();
    const from = performance.now();
    while (calls.ends.length === 0) {
      last().cut();
      vi.advanceTimersByTime(3_000);
    }
    expect(performance.now() - from).toBe(WAIT_MS + 3_000);
    expect(calls.ends).toEqual(['再接続できませんでした。通信の状態を確認してください。']);
  });

  it('作った人が戻るのを待つ間に切れた人は、サーバーが伝えた残り時間まで試し続ける', () => {
    const { calls } = enter();
    last().receive({ kind: 'wait', left: 280 });
    last().cut();
    const from = performance.now();
    while (calls.ends.length === 0) {
      last().cut();
      vi.advanceTimersByTime(3_000);
    }
    expect(performance.now() - from).toBeGreaterThanOrEqual(280_000);
    expect(performance.now() - from).toBeLessThan(290_000);
  });

  it('部屋に入る前の失敗では、つなぎ直さない', () => {
    const { calls } = enter();
    last().cut();
    expect([FakeSocket.all.length, calls.ends]).toEqual([1, ['サーバーにつながりません。通信の状態を確認してください。']]);
  });
});
