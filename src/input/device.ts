// 指での操作が主な端末か
export const TOUCH = window.matchMedia('(pointer: coarse)').matches;
document.documentElement.classList.toggle('touch', TOUCH);

const portrait = window.matchMedia('(orientation: portrait)');

// 指で操作する端末を縦向きに持っているか
export const isUpright = (): boolean => TOUCH && portrait.matches;
