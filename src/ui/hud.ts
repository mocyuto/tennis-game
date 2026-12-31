import { simulateFlight, summarizeFlight } from '../core/ball';
import type { MatchEvent, MatchState, ShotEvent } from '../core/match';
import { BALLS, GOAL, type Judged, type Practice, type Verdict } from '../core/practice';
import { TIEBREAK_POINTS, pointLabel, type Side } from '../core/score';
import type { ShotType } from '../core/shots';
import { isUnlocked, type Skills } from '../core/skills';
import type { Surface } from '../core/surface';
import { length } from '../core/vec';
import type { Slot } from '../input/controls';
import { SHOT_COLORS, staminaColor } from '../render/style';
import { SERVES, SHOT_LABELS, SLOT_KEYS, STAGE_TIPS, STROKES } from './labels';

// 球種の表示の間を押しても反応する、周囲の余白 (px)
const TOUCH_MARGIN = 5;

const REASONS = { out: 'アウト', net: 'ネット', doubleFault: 'ダブルフォルト', notReturned: '' };
const VERDICTS: Record<Exclude<Verdict, 'otherShot'>, string> = {
  success: '成功',
  offTarget: '枠の外',
  net: 'ネット',
  out: 'アウト',
  missed: '打てませんでした',
};

// 試合中の得点と判定、練習中の成績、使える球種の表示
export class Hud {
  private shown = '';
  private names = ['あなた', 'CPU'];

  constructor(
    private readonly root: HTMLElement,
    onQuit: () => void,
  ) {
    root.innerHTML = `
      <table class="score"><caption>タイブレーク（${TIEBREAK_POINTS}ポイント先取）</caption><tbody>
        ${this.names
          .map(
            () => `<tr><td class="server"></td><th scope="row"><span class="name"></span><small></small></th>
              <td class="stamina">体力<span role="meter" aria-label="体力" aria-valuemin="0" aria-valuemax="100"><i></i></span></td>
              <td class="games"></td><td class="points"></td></tr>`,
          )
          .join('')}
      </tbody></table>
      <section class="practice">
        <h1></h1>
        <p class="tip"></p>
        <p class="marks" role="img"></p>
        <p>打った球のポイント <strong class="gained"></strong></p>
        <dl>
          <dt>初速</dt><dd data-shot="speed"></dd>
          <dt>跳ねる高さ</dt><dd data-shot="height"></dd>
          <dt>2バウンド目まで</dt><dd data-shot="distance"></dd>
        </dl>
      </section>
      <p class="message" role="status"></p>
      <ul class="shots"></ul>
      <button type="button" class="quit">やめる</button>
    `;
    const quit = root.querySelector('.quit')!;
    quit.addEventListener('click', onQuit);
    // 試合中のスペースで押されるのを防ぐ、マウスで押したときの選択の抑止
    quit.addEventListener('mousedown', (event) => event.preventDefault());
  }

  show(mode: 'match' | 'practice' | null, rival = 'CPU'): void {
    this.names = ['あなた', rival];
    this.root.querySelectorAll('.name').forEach((name, side) => (name.textContent = this.names[side]!));
    this.root.hidden = mode === null;
    this.find('.score').hidden = mode !== 'match';
    this.find('.practice').hidden = mode !== 'practice';
    this.shown = '';
    this.say('');
    for (const value of this.root.querySelectorAll('[data-shot]')) value.textContent = '-';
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
      const result = `${this.names[event.winner]}の${event.gameWon ? 'ゲーム' : 'ポイント'}`;
      this.say(reason ? `${reason}　${result}` : result);
    }
  }

  render(state: MatchState): void {
    const serving = state.phase.name === 'serve' && state.server === 0;
    const windup = state.phase.name === 'serve' && state.phase.windup !== null;
    const { skills, reserved } = state.players[0];
    const { name } = state.phase;
    this.showStamina(state);
    const key = JSON.stringify([state.score, state.server, state.secondServe, name, reserved, windup]);
    if (key === this.shown) return;
    this.shown = key;

    const { tiebreak } = state.score;
    this.find('.score caption').hidden = !tiebreak;
    this.root.querySelectorAll('.score tr').forEach((row, i) => {
      const side = i as Side;
      row.querySelector('.server')!.textContent = state.server === side ? '●' : '';
      // 友だちとの対戦では、レベルなし
      row.querySelector('small')!.textContent = this.names[1] === 'CPU' ? `Lv${state.players[side].level}` : '';
      const games = row.querySelector<HTMLElement>('.games')!;
      games.hidden = tiebreak;
      games.textContent = String(state.score.games[side]);
      row.querySelector('.points')!.textContent = pointLabel(state.score, side);
    });
    this.showShots(serving ? SERVES : STROKES, skills, reserved);
    if (state.phase.name === 'serve') {
      const second = state.secondServe ? 'セカンドサーブ' : '';
      const waiting = this.names[1] === 'CPU' ? '' : `${this.names[1]}のサーブを待っています`;
      this.say(second || (windup ? '' : serving ? 'サーブを打ってください' : waiting));
    }
  }

  private showStamina({ players }: MatchState): void {
    this.root.querySelectorAll<HTMLElement>('.stamina span').forEach((meter, side) => {
      const { stamina } = players[side as Side];
      const percent = String(Math.ceil(stamina * 100));
      if (meter.getAttribute('aria-valuenow') === percent) return;
      meter.setAttribute('aria-valuenow', percent);
      const bar = meter.querySelector('i')!;
      bar.style.width = `${percent}%`;
      bar.style.background = staminaColor(stamina);
    });
  }

  renderPractice({ stage, match, results, points }: Practice): void {
    const { skills, reserved } = match.players[0];
    const key = JSON.stringify([results, reserved]);
    if (key === this.shown) return;
    this.shown = key;

    const hits = results.filter((verdict) => verdict === 'success').length;
    const { goal, tip } = STAGE_TIPS[stage.shot];
    this.find('.practice h1').textContent = `${SHOT_LABELS[stage.shot]}の練習`;
    this.find('.practice').style.setProperty('--color', SHOT_COLORS[stage.shot]);
    this.find('.tip').textContent = `${goal}。${tip}。${GOAL}球でクリア`;
    const marks = this.find('.marks');
    marks.setAttribute('aria-label', `${BALLS}球中${results.length}球終了、成功${hits}球`);
    marks.innerHTML = Array.from({ length: BALLS }, (_, i) => {
      const verdict = results[i];
      return `<i class="${verdict === undefined ? '' : verdict === 'success' ? 'hit' : 'miss'}"></i>`;
    }).join('');
    const gained = Object.values(points).reduce((sum, value) => sum + value, 0);
    this.find('.gained').textContent = `+${gained}`;
    this.showShots(stage.feed ? STROKES : SERVES, skills, reserved, stage.shot);
  }

  showVerdict({ verdict, shot, points }: Judged): void {
    const text = verdict === 'otherShot' ? `${SHOT_LABELS[shot]}で返球` : VERDICTS[verdict];
    this.say(points > 0 ? `${text}　${SHOT_LABELS[shot]} +${points}` : text);
  }

  // 自分が打った球の速さとバウンド
  showShot({ type, power, position, velocity, spin }: ShotEvent, surface: Surface): void {
    const flight = simulateFlight({ type, power, position, velocity, spin }, 2, surface);
    const { bounceHeight, bounceDistance } = summarizeFlight(flight);
    const crosses = flight.netClearance !== null && flight.netClearance >= 0;
    this.find('[data-shot=speed]').textContent = `${(length(velocity) * 3.6).toFixed(0)} km/h`;
    this.find('[data-shot=height]').textContent = crosses ? `${bounceHeight.toFixed(2)} m` : '-';
    this.find('[data-shot=distance]').textContent = crosses ? `${bounceDistance.toFixed(1)} m` : '-';
  }

  // goalは練習している球種
  private showShots(types: ShotType[], skills: Skills, reserved: ShotType | null, goal?: ShotType): void {
    this.find('.shots').replaceChildren(
      ...types.map((type, slot) => {
        const item = document.createElement('li');
        const unlocked = isUnlocked(type, skills);
        item.style.setProperty('--color', SHOT_COLORS[type]);
        item.classList.toggle('locked', !unlocked);
        item.classList.toggle('active', type === reserved);
        item.classList.toggle('goal', type === goal);
        const key = document.createElement('kbd');
        key.textContent = unlocked ? SLOT_KEYS[slot]! : '未習得';
        item.append(SHOT_LABELS[type], key);
        return item;
      }),
    );
  }

  private find(selector: string): HTMLElement {
    return this.root.querySelector<HTMLElement>(selector)!;
  }

  say(text: string): void {
    this.find('.message').textContent = text;
  }
}
