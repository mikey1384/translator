import type { SrtSegment } from '@shared-types/app';

const ms = (seconds: number) => Math.round(seconds * 1000);
const duration = (cue: SrtSegment) => ms(cue.end) - ms(cue.start);
const lengthOf = (text: string) => Array.from(text.replace(/\s/g, '')).length;
const shiftWords = (cue: SrtSegment, delta: number) =>
  cue.words?.map(w => ({
    ...w,
    start: Math.max(0, w.start + delta),
    end: Math.max(0, w.end + delta),
  }));
const origins = (cue: SrtSegment) => cue.sourceCueIds ?? [cue.id];

// At a duration cut through "3.9 million", transfer one timed word to the
// shorter side. Do not estimate a split from character counts.
function reuniteQuantity(left: SrtSegment, right: SrtSegment) {
  const toLeft = duration(left) < duration(right);
  const donor = toLeft ? right : left;
  const receiver = toLeft ? left : right;
  const words = donor.words;
  if (!words || words.length < 2 || !receiver.words?.length) return false;
  const moved = toLeft ? words[0] : words.at(-1)!;
  const number = left.original.split(' ').at(-1)!;
  const unit = right.original.split(' ')[0];
  if (
    !/^\d+(?:[.,]\d+)*$/.test(number) ||
    left.words?.at(-1)?.word !== number ||
    right.words?.[0]?.word !== unit
  )
    return false;
  const token = toLeft ? unit : number;
  const boundary = donor.start + (toLeft ? words[1].start : moved.start);
  const prior = toLeft ? moved : words[words.length - 2];
  if (
    !Number.isFinite(boundary) ||
    donor.start + prior.end > boundary ||
    boundary - left.start < 0.7 ||
    right.end - boundary < 0.7
  )
    return false;
  const joined = toLeft
    ? left.original + ' ' + token
    : token + ' ' + right.original;
  if (
    lengthOf(joined) > 76 ||
    (toLeft ? boundary - left.start : right.end - boundary) > 6
  )
    return false;
  const kept = donor.original.slice(
    toLeft ? token.length + 1 : 0,
    toLeft ? undefined : -(token.length + 1)
  );
  const remaining = toLeft ? right.end - boundary : boundary - left.start;
  if (!kept.trim() || lengthOf(kept) > 24 * remaining) return false;
  const all = [...left.words!, ...shiftWords(right, right.start - left.start)!];
  const split = left.words!.length + (toLeft ? 1 : -1);
  receiver.sourceCueIds = [...new Set([...origins(left), ...origins(right)])];
  receiver.original = joined;
  donor.original = kept;
  left.words = all.slice(0, split);
  right.words = shiftWords(
    { ...right, words: all.slice(split) },
    left.start - boundary
  );
  left.end = right.start = boundary;
  return true;
}

// Work on fresh speech recognition output, before gap filling or translation.
// A pause filled in for display is not evidence that a sentence continued.
export function groupTranscriptFragments(
  input: SrtSegment[],
  speakers: ReadonlyMap<string, string>
): SrtSegment[] {
  const output: SrtSegment[] = [];
  for (const item of input) {
    const cue = { ...item };
    const left = output.at(-1);
    output.push(cue);
    if (
      !left ||
      duration(left) <= 0 ||
      duration(cue) <= 0 ||
      left.end > cue.start ||
      ms(cue.start - left.end) > 350
    )
      continue;
    const first = speakers.get(left.id),
      second = speakers.get(cue.id);
    if (first && second && first !== second) continue;
    const same = !!first && first === second;
    const ellipsis = (s: SrtSegment) =>
      duration(s) < 350 && /^(?:\.{2,}|…+)$/.test(s.original);
    const flash = same && Math.min(duration(left), duration(cue)) < 350;
    const unit =
      /\d$/.test(left.original) &&
      /^(?:thousand|million|billion|trillion|percent)\b/i.test(cue.original);
    // Exact timed quantities can also be repaired if diarization is absent.
    if (unit && reuniteQuantity(left, cue)) continue;
    if (ms(cue.start - left.end) > 100) continue;
    if (!ellipsis(left) && !ellipsis(cue) && !flash && !(unit && same))
      continue;
    const combined = left.original + ' ' + cue.original;
    const span = cue.end - left.start;
    if (span > 6 || lengthOf(combined) > 76 || lengthOf(combined) > 24 * span)
      continue;
    // Do not create a misleading partial word timeline.
    if (!!left.words?.length !== !!cue.words?.length) continue;
    const retained = duration(left) >= duration(cue) ? left : cue;
    output.splice(-2, 2, {
      ...retained,
      start: left.start,
      end: cue.end,
      original: combined,
      sourceCueIds: [...new Set([...origins(left), ...origins(cue)])],
      words: left.words?.length
        ? [...left.words, ...(shiftWords(cue, cue.start - left.start) ?? [])]
        : undefined,
    });
  }
  return output.map((s, i) => ({ ...s, index: i + 1 }));
}

// Use only measured silence at an already contiguous display boundary.
// Move it only when doing so clears a reading threshold, never into speech.
export function easeTranscriptTiming(input: SrtSegment[]): SrtSegment[] {
  const output = input.map(s => ({ ...s }));
  const readingMs = (s: SrtSegment) =>
    Math.ceil((lengthOf(s.original) * 1000) / 20);
  for (let i = 1; i < output.length; i++) {
    const prev = output[i - 1],
      cur = output[i];
    if (
      prev.end !== cur.start ||
      !prev.words?.length ||
      !cur.words?.length ||
      duration(cur) <= 0
    )
      continue;
    const last = Math.max(...prev.words.map(w => w.end));
    const first = Math.min(...cur.words.map(w => w.start));
    if (
      !Number.isFinite(last) ||
      !Number.isFinite(first) ||
      first < 0 ||
      last <= 0
    )
      continue;
    const available = Math.min(
      200 - Math.ceil(first * 1000),
      duration(prev) - Math.max(700, readingMs(prev)),
      Math.floor((cur.start - prev.start - last) * 1000 + 1e-6)
    );
    const gain = Math.max(
      0,
      ...[700, Math.max(700, readingMs(cur))]
        .map(t => t - duration(cur))
        .filter(n => n <= available)
    );
    if (!gain) continue;
    cur.start -= gain / 1000;
    prev.end = cur.start;
    cur.words = shiftWords(cur, gain / 1000);
  }
  return output;
}
