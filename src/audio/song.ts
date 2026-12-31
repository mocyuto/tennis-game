export const STEPS_PER_BAR = 16;

type Section = 'verse' | 'build' | 'chorus';
// melodyは「音名:16分音符での長さ」の並びで、-は休み
type Bar = { section: Section; chord: Chord; melody: string };
// stepSecondsは16分音符の秒数
export type Song = { stepSeconds: number; bars: Bar[] };
export type Note = { step: number; length: number; pitch: number };

// 低音と、和音の3音 (MIDIの音番号)
export const CHORDS = {
  C: [36, 60, 64, 67],
  Dm: [38, 62, 65, 69],
  Em: [40, 59, 64, 67],
  E: [40, 59, 64, 68],
  F: [41, 60, 65, 69],
  G: [43, 59, 62, 67],
  Am: [45, 60, 64, 69],
} as const;
type Chord = keyof typeof CHORDS;

const bars = (section: Section, lines: [Chord, string][]): Bar[] =>
  lines.map(([chord, melody]) => ({ section, chord, melody }));

// 普段の曲。150BPM
const NORMAL_BARS: Bar[] = [
  ...bars('verse', [
    ['Am', 'A4:3 C5:3 E5:4 D5:2 C5:2 D5:2'],
    ['F', 'C5:6 A4:4 C5:2 D5:2 E5:2'],
    ['C', 'E5:3 G5:3 E5:4 D5:2 C5:2 E5:2'],
    ['G', 'D5:6 B4:4 -:2 B4:2 C5:2'],
    ['Am', 'A4:3 C5:3 E5:4 D5:2 E5:2 G5:2'],
    ['F', 'A5:6 G5:4 E5:2 D5:2 C5:2'],
    ['G', 'D5:3 E5:3 D5:4 B4:2 D5:2 G5:2'],
    ['E', 'G#5:8 -:2 E5:2 G#5:2 B5:2'],
  ]),
  ...bars('build', [
    ['F', 'A5:4 -:2 C5:2 F5:4 E5:4'],
    ['G', 'D5:6 E5:2 D5:4 B4:4'],
    ['Em', 'G5:4 -:2 B4:2 E5:4 D5:4'],
    ['Am', 'C5:6 D5:2 E5:8'],
    ['F', 'A5:4 -:2 F5:2 A5:4 C6:4'],
    ['G', 'B5:6 A5:2 G5:4 D5:4'],
    ['E', 'E5:2 G#5:2 B5:2 E5:2 G#5:2 B5:2 G#5:2 B5:2'],
    ['E', 'E6:12 -:4'],
  ]),
  ...bars('chorus', [
    ['F', 'A5:3 A5:3 C6:4 A5:2 G5:2 A5:2'],
    ['G', 'B5:3 B5:3 D6:4 B5:2 A5:2 G5:2'],
    ['Em', 'G5:6 E5:4 G5:2 A5:2 B5:2'],
    ['Am', 'C6:6 B5:2 A5:4 E5:4'],
    ['F', 'A5:3 A5:3 C6:4 A5:2 G5:2 A5:2'],
    ['G', 'B5:3 C6:3 D6:4 E6:2 D6:2 B5:2'],
    ['C', 'C6:3 G5:3 E5:4 G5:2 C6:2 D6:2'],
    ['C', 'E6:10 -:2 C6:2 B5:2'],
    ['F', 'A5:3 A5:3 C6:4 A5:2 G5:2 A5:2'],
    ['G', 'B5:3 B5:3 D6:4 B5:2 A5:2 G5:2'],
    ['Em', 'G5:6 B5:4 E6:2 D6:2 B5:2'],
    ['Am', 'C6:6 D6:2 E6:8'],
    ['Dm', 'D6:3 C6:3 A5:4 F5:2 A5:2 D6:2'],
    ['G', 'B5:3 D6:3 G5:4 B5:2 C6:2 B5:2'],
    ['Am', 'A5:12 E5:2 G5:2'],
    ['Am', 'A5:8 -:8'],
  ]),
];

// ブレイクポイントとマッチポイントの曲。187.5BPM
const TENSE_BARS: Bar[] = [
  ...bars('chorus', [
    ['Am', 'A5:2 A5:1 A5:1 C6:2 A5:2 E6:4 D6:2 C6:2'],
    ['E', 'B5:2 C6:2 B5:2 A5:2 G#5:4 E5:4'],
    ['F', 'A5:2 A5:1 A5:1 C6:2 A5:2 F6:4 E6:2 C6:2'],
    ['G', 'D6:3 B5:3 G5:4 B5:2 D6:2 G6:2'],
    ['Am', 'E6:2 E6:1 E6:1 D6:2 C6:2 A5:4 C6:2 D6:2'],
    ['F', 'C6:3 A5:3 F5:4 A5:2 C6:2 F6:2'],
    ['Dm', 'D6:3 F6:3 E6:4 D6:2 C6:2 A5:2'],
    ['E', 'B5:2 G#5:2 E5:2 G#5:2 B5:2 D6:2 E6:4'],
    ['F', 'F6:6 E6:2 C6:4 A5:4'],
    ['G', 'D6:6 E6:2 D6:4 B5:4'],
    ['Em', 'E6:6 D6:2 B5:4 G5:4'],
    ['Am', 'C6:3 B5:3 A5:6 C6:2 D6:2'],
    ['F', 'F6:3 E6:3 C6:4 A5:2 C6:2 F6:2'],
    ['G', 'G6:3 F6:3 D6:4 B5:2 D6:2 G6:2'],
    ['E', 'G#5:2 B5:2 E6:2 G#5:2 B5:2 E6:2 D6:2 B5:2'],
    ['E', 'E6:8 G#5:2 B5:2 D6:2 E6:2'],
  ]),
];

export const NORMAL: Song = { stepSeconds: 0.1, bars: NORMAL_BARS };
export const TENSE: Song = { stepSeconds: 0.08, bars: TENSE_BARS };

const SCALE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function parseMelody(melody: string): Note[] {
  let step = 0;
  return melody.split(' ').flatMap((token) => {
    const [, name, sharp, octave, digits] = /^(?:([A-G])(#?)(\d)|-):(\d+)$/.exec(token) ?? [];
    if (!digits) throw new Error(`読めない音符: ${token}`);
    const at = step;
    const length = Number(digits);
    step += length;
    if (!name) return [];
    return [{ step: at, length, pitch: 12 * (Number(octave) + 1) + SCALE[name]! + (sharp ? 1 : 0) }];
  });
}
