import type { SrtSegment, SubtitleDisplayMode } from '@shared-types/app';
import { cueText } from './index.js';

const durationMs = (s: SrtSegment) => Math.round((s.end - s.start) * 1000);
const turn = (text: string) => (/^[-–—]\s/.test(text) ? text : '– ' + text);

/**
 * A word-timed interruption can be shorter than one player update. Show it
 * alongside the next turn, one line per speaker, for both cue intervals.
 * Keep the source cues separate for editing, translation, dubbing and SRT.
 */
export function displayCueText(
  segments: readonly SrtSegment[],
  index: number,
  mode: SubtitleDisplayMode
): string {
  const active = segments[index];
  if (!active) return '';
  const fallback = cueText(active, mode);
  const i = durationMs(active) <= 150 ? index : index - 1;
  const a = segments[i],
    b = segments[i + 1];
  if (
    !a ||
    !b ||
    !a.words?.length ||
    !b.words?.length ||
    durationMs(a) <= 0 ||
    durationMs(a) > 150 ||
    a.end !== b.start ||
    durationMs(b) < 700 ||
    b.end - a.start > 3 ||
    segments[i - 1]?.end > a.start ||
    segments[i + 2]?.start < b.end ||
    !/[\p{L}\p{N}]/u.test(a.original)
  )
    return fallback;

  const pair = (language: 'original' | 'translation') => {
    const first = cueText(a, language).trim(),
      second = cueText(b, language).trim();
    if (
      !first ||
      !second ||
      /[\r\n]/.test(first + second) ||
      Array.from(first).length > 16 ||
      Array.from(second).length > 56
    )
      return '';
    // An identical preceding cue already holds this reply on screen.
    const prior = segments[i - 1];
    if (prior?.end === a.start && cueText(prior, language).trim() === first)
      return '';
    return first === second ? first : turn(first) + '\n' + turn(second);
  };
  if (mode !== 'dual') return pair(mode) || fallback;
  const original = pair('original');
  if (!a.translation?.trim() && !b.translation?.trim())
    return original || fallback;
  if (!a.translation?.trim() || !b.translation?.trim()) return fallback;
  const translation = pair('translation');
  return original && translation ? original + '\n' + translation : fallback;
}
