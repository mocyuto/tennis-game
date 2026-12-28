import type { PlayerInput } from './core/match';
import { Controls } from './input/controls';
import { MenuHero } from './menuHero';
import { enterRoom, type Room } from './net/room';
import { CourtScene } from './render/scene';
import { loadLook } from './save/storage';
import { SHOT_LABELS, STROKES } from './ui/labels';
import { Lobby } from './ui/lobby';

const SEND_INTERVAL = 50;
const AIM_WIDTH = 8;

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const root = element('menu');
const scene = new CourtScene(element<HTMLCanvasElement>('view'));
const controls = new Controls(root);
const hero = new MenuHero(root, scene);
const lobby = new Lobby(root, { onCreate: () => enter(null), onJoin: enter, onLeave: () => leave() });
const look = loadLook();

let room: Room | null = null;
let timer = 0;

function readInput(): PlayerInput {
  const slot = controls.takeSlot();
  const x = controls.pointer ? (controls.pointer.x / window.innerWidth - 0.5) * AIM_WIDTH : 0;
  return { move: controls.move, aim: { x, z: -9 }, shot: slot === null ? null : STROKES[slot]! };
}

// 変化があったときだけ送信
function sendInputs(to: Room): void {
  let last = '';
  timer = window.setInterval(() => {
    const input = readInput();
    const text = JSON.stringify(input);
    if (text !== last) to.send(input);
    last = text;
  }, SEND_INTERVAL);
}

function leave(reason?: string): void {
  clearInterval(timer);
  room?.close();
  room = null;
  lobby.showEntry(reason);
  hero.show(look, 'cheer');
}

function enter(code: string | null): void {
  const me = code === null ? 0 : 1;
  const shots = ['なし', 'なし'];
  const entered = enterRoom(
    code,
    (message) => {
      if (room !== entered) return;
      if (message.kind === 'room') {
        lobby.showWaiting(message.code);
        hero.show(look, 'swing');
      }
      if (message.kind === 'ready') {
        lobby.showMatched();
        hero.show(look, 'cheer');
        controls.takeSlot();
        sendInputs(entered);
      }
      if (message.kind === 'input') {
        const { side, input } = message;
        if (input.shot) shots[side] = SHOT_LABELS[input.shot];
        const text = `移動 (${input.move.x}, ${input.move.z})　狙い ${input.aim.x.toFixed(1)}m　${shots[side]}`;
        lobby.showInput(side === me ? 0 : 1, text);
      }
    },
    (reason) => {
      if (room === entered) leave(reason);
    },
  );
  room = entered;
}

scene.setAim(null);
leave();
scene.start((seconds) => hero.update(seconds));
