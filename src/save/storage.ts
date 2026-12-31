import { NEW_PROGRESS, parseBeaten, parseProgress, type Progress } from '../core/progress';
import { FRIEND_LEVEL, evenSkills, parseFriendSkills, type Skills } from '../core/skills';
import { parseSurface, type Surface } from '../core/surface';
import { DEFAULT_LOOK, openLook, parseLook, type Look } from '../render/look';

const PROGRESS_KEY = 'tennis-game.progress';
const BEATEN_KEY = 'tennis-game.beaten';
const FRIEND_SKILLS_KEY = 'tennis-game.friendSkills';
const LOOK_KEY = 'tennis-game.look';
const SURFACE_KEY = 'tennis-game.surface';

function load<T>(key: string, parse: (value: unknown) => T | null, fallback: T): T {
  try {
    return parse(JSON.parse(localStorage.getItem(key) ?? 'null')) ?? fallback;
  } catch {
    return fallback;
  }
}

// 保存の成否
function save(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export const loadProgress = (): Progress => load(PROGRESS_KEY, parseProgress, NEW_PROGRESS);
export const saveProgress = (progress: Progress): boolean => save(PROGRESS_KEY, progress);
export const loadBeaten = (): number => load(BEATEN_KEY, parseBeaten, 0);
export const saveBeaten = (level: number): boolean => save(BEATEN_KEY, level);
export const loadFriendSkills = (): Skills =>
  load(FRIEND_SKILLS_KEY, parseFriendSkills, evenSkills(FRIEND_LEVEL));
export const saveFriendSkills = (skills: Skills): boolean => save(FRIEND_SKILLS_KEY, skills);
export const loadLook = (): Look => openLook(load(LOOK_KEY, parseLook, DEFAULT_LOOK), loadBeaten());
export const saveLook = (look: Look): boolean => save(LOOK_KEY, look);
export const loadSurface = (): Surface => load(SURFACE_KEY, parseSurface, 'hard');
export const saveSurface = (surface: Surface): boolean => save(SURFACE_KEY, surface);
