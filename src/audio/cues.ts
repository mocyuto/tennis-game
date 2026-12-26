import { DOUBLES_HALF_WIDTH, HALF_LENGTH } from '../core/court';
import type { MatchState } from '../core/match';
import type { ShotType } from '../core/shots';
import { length, type Vec3 } from '../core/vec';

// 強さ (0〜1) と左右の位置 (-1〜1)
type Sounding = { level: number; pan: number };

export type Cue =
  | ({ kind: 'hit'; type: ShotType } & Sounding)
  | ({ kind: 'bounce' } & Sounding)
  | ({ kind: 'net' } & Sounding)
  | { kind: 'applause'; game: boolean }
  | { kind: 'result'; won: boolean }
  | { kind: 'click' };

const SLOWEST_HIT = 8;
const FASTEST_HIT = 50;
const FASTEST_FALL = 9;
// 転がる球の細かい接地を無音にする境目
const QUIETEST_FALL = 0.8;
const FAR_LEVEL = 0.45;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

// 遠い側ほど小さく、左右の位置に応じた振り分け
function place(strength: number, { x, z }: Vec3): Sounding {
  const near = clamp((z + HALF_LENGTH) / (2 * HALF_LENGTH), 0, 1);
  return {
    level: strength * (FAR_LEVEL + (1 - FAR_LEVEL) * near),
    pan: clamp(x / DOUBLES_HALF_WIDTH, -1, 1) * 0.7,
  };
}

export function hitCue(type: ShotType, position: Vec3, velocity: Vec3): Cue {
  const speed = clamp((length(velocity) - SLOWEST_HIT) / (FASTEST_HIT - SLOWEST_HIT), 0, 1);
  return { kind: 'hit', type, ...place(0.35 + 0.65 * speed, position) };
}

export function bounceCue(position: Vec3, fallSpeed: number): Cue[] {
  if (fallSpeed < QUIETEST_FALL) return [];
  const strength = clamp(fallSpeed / FASTEST_FALL, 0.1, 1);
  return [{ kind: 'bounce', ...place(strength, position) }];
}

// 1ステップで鳴らす音。ポイント後に弾む球はeventsに入らないため、球の変化で判定
export function matchCues(previous: MatchState, { ball, events }: MatchState): Cue[] {
  const cues: Cue[] = [];
  const before = previous.ball;
  if (ball && before && ball.shot === before.shot) {
    if (ball.touchedNet && !before.touchedNet) {
      const strength = clamp(length(before.velocity) / 30, 0.3, 1);
      cues.push({ kind: 'net', ...place(strength, ball.position) });
    }
    if (ball.bounces > before.bounces) {
      cues.push(...bounceCue(ball.position, -before.velocity.y));
    }
  }
  for (const event of events) {
    if (event.kind === 'hit') cues.push(hitCue(event.hit.type, event.hit.position, event.hit.velocity));
    if (event.kind === 'point') cues.push({ kind: 'applause', game: event.gameWon });
  }
  return cues;
}
