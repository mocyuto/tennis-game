import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FRIEND_LEVEL, evenSkills, type Skills } from '../core/skills';
import { DEFAULT_LOOK } from '../render/look';
import { createFriendMatch } from './hostedMatch';
import { CLOSE, toSnapshot, type ServerMessage } from './protocol';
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

const page = Object.assign(new EventTarget(), { hidden: false });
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
  vi.stubGlobal('document', page);
  FakeSocket.all = [];
  page.hidden = false;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('試合中の再接続', () => {
  it('切れたらすぐに、同じ合い鍵で部屋に戻る', () => {
    const { calls } = enter({ tiebreak: true });
    const made = new URL(last().url);
    last().receive({ kind: 'room', code: 'QRSTUV' });
    last().receive(START);
    last().cut();
    expect([FakeSocket.all.length, calls.lost, calls.ends]).toEqual([2, 1, []]);
    const back = new URL(last().url);
    expect([made.pathname, back.pathname]).toEqual(['/rooms', '/rooms/QRSTUV']);
    expect(back.searchParams.get('key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(back.searchParams.get('key')).toBe(made.searchParams.get('key'));
    last().receive(START);
    expect(calls.messages).toEqual(['room', 'start', 'start']);
  });

  it('何も届かないまま5秒たったら、切れたとみなす', () => {
    const { calls } = enter();
    last().receive(START);
    vi.advanceTimersByTime(4_999);
    last().receive({ kind: 'wait' });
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
    expect(calls.ends).toEqual(['1分以内に再接続できなかったため、試合を終わりました。']);
  });

  it('一度戻った後にまた切れても、1分間は試し続ける', () => {
    const { calls } = enter();
    last().receive(START);
    last().cut();
    vi.advanceTimersByTime(4_000);
    last().receive(START);
    for (let i = 0; i < 15; i++) {
      vi.advanceTimersByTime(4_000);
      last().receive({ kind: 'wait' });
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

  it.each([
    [CLOSE.left, '相手との接続が切れました。'],
    [CLOSE.timeUp, '30分たったため、試合を終わりました。'],
    [CLOSE.notFound, '切れている間に部屋が閉じたため、試合を終わりました。'],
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

  it('試合が始まる前に切れたら、つなぎ直さない', () => {
    const { calls } = enter({ tiebreak: false });
    last().receive({ kind: 'room', code: 'QRSTUV' });
    vi.advanceTimersByTime(60_000);
    expect(calls.ends).toEqual([]);
    last().cut();
    expect([FakeSocket.all.length, calls.ends]).toEqual([1, ['サーバーとの接続が切れました。']]);
  });

  it('読めないデータが届いたら、再読み込みを案内する', () => {
    const { calls } = enter();
    last().receive({ kind: 'new' });
    expect(calls.ends).toEqual(['ゲームが更新されました。ページを再読み込みしてください。']);
  });
});
