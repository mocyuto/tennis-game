// 単位はメートル。ネットが z = 0、手前のコートが z > 0、手前から見て右が x > 0
export const HALF_LENGTH = 11.885;
export const SINGLES_HALF_WIDTH = 4.115;
export const DOUBLES_HALF_WIDTH = 5.485;
export const SERVICE_LINE = 6.4;
export const NET_POST_X = 5.03;

const NET_CENTER_HEIGHT = 0.914;
const NET_POST_HEIGHT = 1.07;

export function netHeightAt(x: number): number {
  const t = Math.min(1, Math.abs(x) / NET_POST_X);
  return NET_CENTER_HEIGHT + (NET_POST_HEIGHT - NET_CENTER_HEIGHT) * t;
}
