import type { MatchEvent, MatchState } from '../core/match';
import { pointLabel, type Side } from '../core/score';
import type { ShotType } from '../core/shots';
import { isUnlocked, type Skills } from '../core/skills';
import type { Slot } from '../input/controls';
import { SHOT_COLORS } from '../render/style';
import { SERVES, SHOT_LABELS, SLOT_KEYS, STROKES } from './labels';

// 球種の表示の間を押しても反応する、周囲の余白 (px)
const TOUCH_MARGIN = 5;

const NAMES = ['あなた', 'CPU'] as const;
const REASONS = { out: 'アウト', net: 'ネット', doubleFault: 'ダブルフォルト', notReturned: '' };

// 試合中の得点、判定、使える球種の表示
export class Hud {
  private shown = '';

  constructor(
    private readonly root: HTMLElement,
    onQuit: () => void,
  ) {
    root.innerHTML = `
      <table class="score"><tbody>
        ${NAMES.map(
          (name) => `<tr><td class="server"></td><th scope="row">${name}<small></small></th>
            <td class="games"></td><td class="points"></td></tr>`,
        ).join('')}
      </tbody></table>
      <p class="message" role="status"></p>
      <ul class="shots"></ul>
      <button type="button" class="quit">やめる</button>
    `;
    const quit = root.querySelector('.quit')!;
    quit.addEventListener('click', onQuit);
    // 試合中のスペースで押されるのを防ぐ、マウスで押したときの選択の抑止
    quit.addEventListener('mousedown', (event) => event.preventDefault());
  }

  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
    this.shown = '';
    this.say('');
  }

  // 画面上の位置にある球種
  slotAt(x: number, y: number): Slot | null {
    const index = [...this.root.querySelectorAll('.shots li')].findIndex((item) => {
      const { left, right, top, bottom } = item.getBoundingClientRect();
      return (
        x > left - TOUCH_MARGIN && x < right + TOUCH_MARGIN && y > top - TOUCH_MARGIN && y < bottom + TOUCH_MARGIN
      );
    });
    return index < 0 ? null : (index as Slot);
  }

  handle(event: MatchEvent): void {
    if (event.kind === 'hit') this.say('');
    if (event.kind === 'fault') this.say(`${REASONS[event.reason]}（フォルト）`);
    if (event.kind === 'point') {
      const reason = REASONS[event.reason];
      const result = `${NAMES[event.winner]}の${event.gameWon ? 'ゲーム' : 'ポイント'}`;
      this.say(reason ? `${reason}　${result}` : result);
    }
  }

  render(state: MatchState): void {
    const serving = state.phase.name === 'serve' && state.server === 0;
    const { skills, reserved } = state.players[0];
    const { name } = state.phase;
    const key = JSON.stringify([state.score, state.server, state.secondServe, name, reserved]);
    if (key === this.shown) return;
    this.shown = key;

    this.root.querySelectorAll('.score tr').forEach((row, i) => {
      const side = i as Side;
      row.querySelector('.server')!.textContent = state.server === side ? '●' : '';
      row.querySelector('small')!.textContent = `Lv${state.players[side].level}`;
      row.querySelector('.games')!.textContent = String(state.score.games[side]);
      row.querySelector('.points')!.textContent = pointLabel(state.score, side);
    });
    this.root.querySelector('.shots')!.replaceChildren(
      ...(serving ? SERVES : STROKES).map((type, i) => this.shotItem(type, i, skills, type === reserved)),
    );
    if (state.phase.name === 'serve') {
      const second = state.secondServe ? 'セカンドサーブ' : '';
      this.say(serving ? second || 'サーブを打ってください' : second);
    }
  }

  private shotItem(type: ShotType, slot: number, skills: Skills, active: boolean): HTMLElement {
    const item = document.createElement('li');
    const unlocked = isUnlocked(type, skills);
    item.style.setProperty('--color', SHOT_COLORS[type]);
    item.classList.toggle('locked', !unlocked);
    item.classList.toggle('active', active);
    const key = document.createElement('kbd');
    key.textContent = unlocked ? SLOT_KEYS[slot]! : '未習得';
    item.append(SHOT_LABELS[type], key);
    return item;
  }

  private say(text: string): void {
    this.root.querySelector('.message')!.textContent = text;
  }
}
