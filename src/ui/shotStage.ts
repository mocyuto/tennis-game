import type { ShotType } from '../core/shots';
import { MAX_STAGE, shotPointsLeft, shotStage, type Skills } from '../core/skills';

// 球種の段階と、次の段階までのポイント
export function shotStageHtml(type: ShotType, skills: Skills): string {
  const stage = shotStage(type, skills);
  const pips = Array.from({ length: MAX_STAGE }, (_, i) => `<i class="${i < stage ? 'on' : ''}"></i>`);
  return `
    <span class="stage" role="img" aria-label="${MAX_STAGE}段階中${stage}">${pips.join('')}</span>
    <small>${stage < MAX_STAGE ? `あと${shotPointsLeft(type, skills)}ポイント` : '最大'}</small>`;
}
