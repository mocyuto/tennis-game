import { SURFACES, type Surface } from '../core/surface';
import { GROUNDS } from '../render/court';
import { SURFACE_LABELS } from './labels';

// コートの種類を選ぶ欄
export function createSurfacePicker(selected: Surface, onChange: (surface: Surface) => void): HTMLElement {
  const root = document.createElement('fieldset');
  root.className = 'surfaces';
  root.innerHTML = `
    <legend>コート</legend>
    ${SURFACES.map((surface) => {
      const { name, effect } = SURFACE_LABELS[surface];
      return `
        <label style="--color: ${GROUNDS[surface].court}">
          <input type="radio" name="surface" value="${surface}" ${surface === selected ? 'checked' : ''} />
          <span>${name}<small>${effect}</small></span></label>`;
    }).join('')}`;
  root.addEventListener('change', ({ target }) => onChange((target as HTMLInputElement).value as Surface));
  return root;
}
