export type Side = 0 | 1;
// tiebreakは、1回のタイブレークだけで決める試合
export type Score = { tiebreak: boolean; points: [number, number]; games: [number, number] };

export const GAMES_TO_WIN = 3;
export const TIEBREAK_POINTS = 7;
export const NEW_SCORE: Score = { tiebreak: false, points: [0, 0], games: [0, 0] };

export const other = (side: Side): Side => (side === 0 ? 1 : 0);

const addTo = ([a, b]: [number, number], side: Side): [number, number] =>
  side === 0 ? [a + 1, b] : [a, b + 1];

// 必要なポイントに、2点差以上で到達
const isAhead = (points: [number, number], side: Side, needed: number): boolean =>
  points[side] >= needed && points[side] - points[other(side)] >= 2;

export function winPoint(
  score: Score,
  side: Side,
): { score: Score; gameWon: boolean } {
  const points = addTo(score.points, side);
  if (score.tiebreak) return { score: { ...score, points }, gameWon: isAhead(points, side, TIEBREAK_POINTS) };
  if (!isAhead(points, side, 4)) return { score: { ...score, points }, gameWon: false };
  const games = addTo(score.games, side);
  return { score: { ...score, points: [0, 0], games }, gameWon: true };
}

export const isMatchWon = ({ tiebreak, points, games }: Score, side: Side): boolean =>
  tiebreak ? isAhead(points, side, TIEBREAK_POINTS) : games[side] >= GAMES_TO_WIN;

// ブレイクポイントかマッチポイント。どちらの選手のものでも該当
export const isCrucial = (score: Score, server: Side): boolean =>
  !isMatchWon(score, 0) &&
  !isMatchWon(score, 1) &&
  ([0, 1] as const).some((side) => {
    const next = winPoint(score, side);
    return next.gameWon && ((!score.tiebreak && side !== server) || isMatchWon(next.score, side));
  });

const LABELS = ['0', '15', '30', '40'];

export function pointLabel({ tiebreak, points }: Score, side: Side): string {
  const own = points[side];
  if (tiebreak) return String(own);
  const rival = points[other(side)];
  if (own >= 3 && rival >= 3) return own > rival ? 'Ad' : '40';
  return LABELS[own]!;
}

// サーブ位置。ポイントの合計が偶数なら右側
export const servesFromRight = ({ points }: Score): boolean => (points[0] + points[1]) % 2 === 0;
