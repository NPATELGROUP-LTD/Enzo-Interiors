// The film's bar map, shared with scripts/compose-music.mjs through
// timeline.json: every section starts on a downbeat of the soundtrack.
import TL from "./timeline.json";

export const FPS = TL.fps;
/** Frames per beat (15 at 120 BPM, 30fps) and per bar. */
export const BEAT = (TL.fps * 60) / TL.bpm;
export const BAR = BEAT * 4;
if (!Number.isInteger(BEAT)) throw new Error(`timeline.json: ${TL.bpm} BPM at ${TL.fps}fps is not a whole number of frames per beat`);

export type Cut = keyof typeof TL.cuts;
export type SectionKey = "open" | "address" | "home" | "pages" | "booking" | "run" | "portal" | "wall" | "end";
export interface Section {
  from: number;
  len: number;
  to: number;
}
export type Timeline = Record<SectionKey, Section> & { total: number };

export function timeline(cut: Cut): Timeline {
  let at = 0;
  const out = {} as Record<SectionKey, Section>;
  for (const [key, bars] of TL.cuts[cut] as [SectionKey, number][]) {
    out[key] = { from: at, len: bars * BAR, to: at + bars * BAR };
    at += bars * BAR;
  }
  return { ...out, total: at + TL.tailFrames };
}
