import { NEW_PROGRESS, parseProgress, type Progress } from '../core/progress';
import { FRIEND_LEVEL, evenSkills, parseFriendSkills, type Skills } from '../core/skills';
import { DEFAULT_LOOK, parseLook, type Look } from '../render/look';

const PROGRESS_KEY = 'tennis-game.progress';
const FRIEND_SKILLS_KEY = 'tennis-game.friendSkills';
const LOOK_KEY = 'tennis-game.look';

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
export const loadFriendSkills = (): Skills =>
  load(FRIEND_SKILLS_KEY, parseFriendSkills, evenSkills(FRIEND_LEVEL));
export const saveFriendSkills = (skills: Skills): boolean => save(FRIEND_SKILLS_KEY, skills);
export const loadLook = (): Look => load(LOOK_KEY, parseLook, DEFAULT_LOOK);
export const saveLook = (look: Look): boolean => save(LOOK_KEY, look);
