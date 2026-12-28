import type { PlayerInput } from './core/match';
import type { Side } from './core/score';
import { Controls } from './input/controls';
import { enterRoom, type Room } from './net/room';
import { SHOT_LABELS, STROKES } from './ui/labels';

const SEND_INTERVAL = 50;
const AIM_WIDTH = 8;

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = element<HTMLCanvasElement>('view');
const controls = new Controls(canvas);

const show = (text: string) => (element('status').textContent = text);

function readInput(): PlayerInput {
  const { left, width } = canvas.getBoundingClientRect();
  const slot = controls.takeSlot();
  const x = controls.pointer ? ((controls.pointer.x - left) / width - 0.5) * AIM_WIDTH : 0;
  return { move: controls.move, aim: { x, z: -9 }, shot: slot === null ? null : STROKES[slot]! };
}

// 変化があったときだけ送信
function sendInputs(room: Room): number {
  let last = '';
  return window.setInterval(() => {
    const input = readInput();
    const text = JSON.stringify(input);
    if (text !== last) room.send(input);
    last = text;
  }, SEND_INTERVAL);
}

function enter(code: string | null): void {
  const me: Side = code === null ? 0 : 1;
  const shots = ['なし', 'なし'];
  let timer = 0;
  element('entry').hidden = true;
  show('接続しています。');

  const room = enterRoom(
    code,
    (message) => {
      if (message.kind === 'room') show(`合言葉は ${message.code}　相手の参加を待っています。`);
      if (message.kind === 'ready') {
        show('つながりました。');
        element('play').hidden = false;
        controls.takeSlot();
        timer = sendInputs(room);
      }
      if (message.kind === 'input') {
        const { side, input } = message;
        if (input.shot) shots[side] = SHOT_LABELS[input.shot];
        element(side === me ? 'player0' : 'player1').textContent =
          `移動 (${input.move.x}, ${input.move.z})　狙い ${input.aim.x.toFixed(1)}m　球種 ${shots[side]}`;
      }
    },
    (reason) => {
      clearInterval(timer);
      show(reason);
      element('play').hidden = true;
      element('entry').hidden = false;
    },
  );
}

element('create').onclick = () => enter(null);
element<HTMLFormElement>('join').onsubmit = (event) => {
  event.preventDefault();
  enter(element<HTMLInputElement>('code').value.trim().toUpperCase());
};
