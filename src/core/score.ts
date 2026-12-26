export type Side = 0 | 1;
export type Score = { points: [number, number]; games: [number, number] };

export const GAMES_TO_WIN = 3;
export const NEW_SCORE: Score = { points: [0, 0], games: [0, 0] };

export const other = (side: Side): Side => (side === 0 ? 1 : 0);

const addTo = ([a, b]: [number, number], side: Side): [number, number] =>
  side === 0 ? [a + 1, b] : [a, b + 1];

export function winPoint(
  score: Score,
  side: Side,
): { score: Score; gameWon: boolean } {
  const points = addTo(score.points, side);
  if (points[side] < 4 || points[side] - points[other(side)] < 2) {
    return { score: { ...score, points }, gameWon: false };
  }
  const games = addTo(score.games, side);
  return { score: { points: [0, 0], games }, gameWon: true };
}

export const isMatchWon = ({ games }: Score, side: Side): boolean => games[side] >= GAMES_TO_WIN;

const LABELS = ['0', '15', '30', '40'];

export function pointLabel({ points }: Score, side: Side): string {
  const own = points[side];
  const rival = points[other(side)];
  if (own >= 3 && rival >= 3) return own > rival ? 'Ad' : '40';
  return LABELS[own]!;
}

// サーブ位置。ポイントの合計が偶数なら右側
export const servesFromRight = ({ points }: Score): boolean => (points[0] + points[1]) % 2 === 0;
