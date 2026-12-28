import { describe, expect, it } from 'vitest';
import { parseClientMessage, parseServerMessage } from './protocol';

const INPUT = { move: { x: 0, z: -1 }, aim: { x: 2, z: -9 }, shot: 'topspin' };
const message = (input: unknown) => JSON.stringify({ kind: 'input', input });

describe('端末から届くデータ', () => {
  it('操作を受け取り、余分な項目を捨てる', () => {
    expect(parseClientMessage(message({ ...INPUT, level: 10 }))).toEqual({ kind: 'input', input: INPUT });
    expect(parseClientMessage(message({ ...INPUT, shot: null }))?.input.shot).toBeNull();
  });

  it('大きすぎる値を範囲内に収める', () => {
    const wild = { ...INPUT, move: { x: 99, z: -99 }, aim: { x: 1e300, z: 0 } };
    expect(parseClientMessage(message(wild))?.input).toMatchObject({ move: { x: 1, z: -1 }, aim: { x: 30, z: 0 } });
  });

  it.each([
    'こわれた文字列',
    'null',
    '[]',
    '{"kind":"other"}',
    message(null),
    message({ ...INPUT, move: undefined }),
    message({ ...INPUT, move: { x: '1', z: 0 } }),
    message({ ...INPUT, shot: 'constructor' }),
    message({ ...INPUT, shot: undefined }),
    '{"kind":"input","input":{"move":{"x":1e999,"z":0},"aim":{"x":0,"z":0},"shot":null}}',
    message({ ...INPUT, note: 'x'.repeat(1_000) }),
    new ArrayBuffer(8),
  ])('想定外のデータ %s を断る', (data) => {
    expect(parseClientMessage(data)).toBeNull();
  });
});

describe('サーバーから届くデータ', () => {
  it('決まった形だけを受け取る', () => {
    const input = { kind: 'input', side: 1, input: INPUT };
    expect(parseServerMessage(JSON.stringify(input))).toEqual(input);
    expect(parseServerMessage('{"kind":"room","code":"ABC234"}')).toEqual({ kind: 'room', code: 'ABC234' });
    expect(parseServerMessage('{"kind":"ready"}')).toEqual({ kind: 'ready' });
  });

  it.each(['{"kind":"room","code":"<b>"}', JSON.stringify({ kind: 'input', side: 2, input: INPUT })])(
    '想定外のデータ %s を断る',
    (data) => {
      expect(parseServerMessage(data)).toBeNull();
    },
  );
});
