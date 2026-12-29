import {
  ABILITIES,
  LEARNABLE_SHOTS,
  MAX_STAGE,
  isUnlocked,
  maxStage,
  pointsLeft,
  raiseSkill,
  resetSkills,
  toggleStop,
  type Ability,
  type SkillChoice,
  type Skills,
} from '../core/skills';
import { SHOT_COLORS } from '../render/style';
import { SHOT_LABELS } from './labels';

const ABILITY_LABELS: Record<Ability, { name: string; effect: string }> = {
  speed: { name: '足の速さ', effect: '速く走れる' },
  stop: { name: 'ストップ', effect: '走っている状態からすぐ止まれる' },
  stamina: { name: '体力', effect: '走ったり打ったりしても疲れにくい' },
  forehand: { name: 'フォアハンド', effect: '体の右側で打つストロークが速くなり、ミスが減る' },
  backhand: { name: 'バックハンド', effect: '体の左側で打つストロークが速くなり、ミスが減る' },
  power: { name: '球威', effect: 'サーブ、ボレー、スマッシュが速い。安定感が低いとミスも増えやすい' },
  control: { name: '安定感', effect: 'サーブ、ボレー、スマッシュのミスが減る' },
};

// スキルポイントの振り分け。onChangeは保存の成否を返す
export function createSkillPanel(
  level: number,
  skills: Skills,
  onChange: (skills: Skills) => boolean,
): HTMLElement {
  let saved = true;
  const root = document.createElement('section');
  root.className = 'skills';

  const abilityRow = (ability: Ability, left: number) => {
    const { name, effect } = ABILITY_LABELS[ability];
    const stage = skills[ability];
    const pips = Array.from({ length: MAX_STAGE }, (_, i) => `<i class="${i < stage ? 'on' : ''}"></i>`);
    return `
      <li><span>${name}<small>${effect}</small></span>
        <span class="stage" role="img" aria-label="${MAX_STAGE}段階中${stage}">${pips.join('')}</span>
        <button type="button" data-skill="${ability}" aria-label="${name}${stage < MAX_STAGE ? 'を上げる' : 'は最大'}"
          aria-disabled="${left < 1 || stage === MAX_STAGE}">${stage < MAX_STAGE ? '＋' : '最大'}</button></li>`;
  };
  const switchRow = (ability: Ability, left: number) => {
    const { name, effect } = ABILITY_LABELS[ability];
    const on = skills[ability] > 0;
    return `
      <li class="shot switch ${on ? '' : 'locked'}" style="--color: #ffab1f"><span>${name}<small>${effect}</small></span>
        <button type="button" data-skill="${ability}" aria-label="${name}を${on ? 'OFF' : 'ON'}にする"
          aria-disabled="${left < 1 && !on}">${on ? 'OFF' : 'ON'}にする</button></li>`;
  };
  const shotRow = (type: (typeof LEARNABLE_SHOTS)[number], left: number) => {
    const known = isUnlocked(type, skills);
    return `
      <li class="shot ${known ? '' : 'locked'}" style="--color: ${SHOT_COLORS[type]}">${SHOT_LABELS[type]}
        <button type="button" data-skill="${type}" aria-label="${SHOT_LABELS[type]}${known ? 'は習得済み' : 'を覚える'}"
          aria-disabled="${left < 1 || known}">${known ? '習得済み' : '覚える'}</button></li>`;
  };

  const update = (next: Skills, pressed: string) => {
    if (next === skills) return;
    skills = next;
    saved = onChange(skills);
    render();
    // 描き直しで外れるフォーカスの復元。続けて押しても別のボタンが動かないよう、押したボタンに固定
    root.querySelector<HTMLElement>(pressed)!.focus({ preventScroll: true });
  };

  function render(): void {
    const left = pointsLeft(level, skills);
    root.innerHTML = `
      <h2>スキル<span class="${left > 0 ? 'left some' : 'left'}">残り ${left} ポイント</span></h2>
      <ul>${ABILITIES.map((ability) => (maxStage(ability) > 1 ? abilityRow : switchRow)(ability, left)).join('')}</ul>
      <ul class="learn">${LEARNABLE_SHOTS.map((type) => shotRow(type, left)).join('')}</ul>
      <button type="button" class="reset" aria-disabled="${left === pointsLeft(level, resetSkills(skills))}">すべて振り直す</button>
      ${saved ? '' : '<p class="error">このブラウザには保存できないため、閉じると振り分けが元に戻ります。</p>'}`;
    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-skill]')) {
      const choice = button.dataset.skill as SkillChoice;
      button.addEventListener('click', () =>
        update(choice === 'stop' ? toggleStop(level, skills) : raiseSkill(level, skills, choice), `[data-skill=${choice}]`),
      );
    }
    root.querySelector('.reset')!.addEventListener('click', () => update(resetSkills(skills), '.reset'));
  }

  render();
  return root;
}
