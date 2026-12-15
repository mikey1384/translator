import { checkTranslationText } from './translation-refusal.js';
import type { SrtSegment } from '@shared-types/app';

export function attachPartialTranslation(
  error: unknown,
  segments: SrtSegment[]
): void {
  if (error && typeof error === 'object')
    Object.defineProperty(error, 'partialSegments', {
      value: segments.map(s => ({ ...s })),
      configurable: true,
      enumerable: false,
    });
}
export class IncompleteTranslationError extends Error {
  declare readonly partialSegments: SrtSegment[];
  constructor(partialSegments: SrtSegment[]) {
    super('__i18n__:errors.translationIncomplete');
    this.name = 'IncompleteTranslationError';
    attachPartialTranslation(this, partialSegments);
  }
}
const clean = (text: string) => text.replace(/[\uFEFF\u200B]/g, '').trim();

/** IDs are authoritative. Never fill a missing ID with a neighbouring line,
 * context, duplicate ID or commentary merely because the output count matches. */
export function parseTranslationLines(
  response: string,
  ids: number[]
): Map<number, string> {
  const marked = /^\s*@@SUB_LINE@@/im.test(response);
  const expected = new Set(ids);
  let previous: number | undefined;
  const values = new Map<number, string>();
  const duplicates = new Set<number>();
  for (const raw of String(response || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')) {
    const line = clean(raw);
    if (marked && !/^@@SUB_LINE@@/i.test(line)) {
      // Never interpret a wrapped time or range as a new bare cue ID.
      if (
        previous !== undefined &&
        /[가-힣]/.test(line) &&
        !/^(?:Line\s+\d+|(?:note|참고|설명)\s*:)/i.test(line) &&
        values.get(previous)
      ) {
        values.set(previous, values.get(previous) + '\n' + line);
      }
      continue;
    }
    previous = undefined;
    const match = line.match(
      /^(?:@@SUB_LINE@@\s*|Line\s*)?(\d+)\s*[:-]\s*(.*)$/i
    );
    if (!match) continue;
    const id = Number(match[1]);
    if (!expected.has(id)) continue;
    if (values.has(id)) {
      duplicates.add(id);
      continue;
    }
    values.set(id, clean(match[2]));
    previous = id;
  }
  for (const id of duplicates) values.delete(id);
  return values;
}

export function isKoreanTarget(language: string): boolean {
  return /^(?:ko(?:[-_].*)?|korean|한국어)$/i.test(language.trim());
}

// A full set of IDs can still put a reply under the question. Only flag
// strong mismatches. Punctuation alone is unreliable in spoken Korean.
export function suspiciousKoreanCues(
  segments: SrtSegment[],
  ids: number[],
  values: Map<number, string>,
  response: string
): Set<number> {
  const extra = [
    ...response.matchAll(/^\s*@@SUB_LINE@@\s*(\d+)\s*[:-]/gim),
  ].some(m => !values.has(Number(m[1])) && !ids.includes(Number(m[1])));
  const flagged = new Set<number>();
  const compact = (s: string) => s.replace(/\s/g, '');
  const question = (s: string) => /[?？]["’”']?$/.test(s.trim());
  for (const [i, id] of ids.entries()) {
    const src = segments[i].original?.trim() ?? '';
    const text = values.get(id);
    if (!src || !text || !/[a-z]/i.test(src)) continue;
    const size = compact(text).length;
    const tiny = compact(src).length <= 12;
    const reply =
      /^(?:네|아니요|예|감사합니다|(?:그)?질문.*감사(?:합니다|드립니다))[.!。]*$/.test(
        compact(text)
      );
    const next = values.get(ids[i + 1]) || '';
    const inverted =
      question(src) &&
      !question(text) &&
      (reply ||
        (question(next) &&
          /^(yes|no|yeah)\b/i.test(segments[i + 1]?.original || '')));
    const extreme =
      (tiny && size > 24) || (compact(src).length >= 42 && size <= 3);
    if (inverted || extreme || (extra && question(src) && !question(text))) {
      // With out-of-range text, even valid in-range lines can be shifted.
      flagged.add(id);
    }
  }
  if (extra && flagged.size) return new Set(values.keys());
  return flagged;
}

export async function completeTranslationCoverage(options: {
  segments: SrtSegment[];
  startIndex: number;
  draft: string;
  targetLang?: string;
  requireSourceEcho?: boolean;
  repair: (missing: { id: number; original: string }[]) => Promise<string>;
  signal?: AbortSignal;
}): Promise<SrtSegment[]> {
  const ids = options.segments.map((_, i) => options.startIndex + i + 1);
  const parse = (raw: string, expected: number[]) => {
    const parsed = parseTranslationLines(raw, expected);
    if (!options.requireSourceEcho) return parsed;
    // Normalise typographic variants but keep words, digits and ordering.
    const normalize = (s: string) =>
      clean(s)
        .normalize('NFKC')
        .replace(/[‘’]/g, "'")
        .replace(/[“”]/g, '"')
        .replace(/\s+/g, ' ');
    for (const [id, line] of parsed) {
      const split = line.lastIndexOf('|||');
      const original =
        options.segments[id - options.startIndex - 1].original ?? '';
      if (split < 0 || normalize(line.slice(0, split)) !== normalize(original))
        parsed.delete(id);
      else parsed.set(id, clean(line.slice(split + 3)));
    }
    return parsed;
  };
  checkTranslationText(options.draft);
  const values = parse(options.draft, ids);
  const korean = isKoreanTarget(options.targetLang ?? '');
  if (korean) {
    for (const id of suspiciousKoreanCues(
      options.segments,
      ids,
      values,
      options.draft
    ))
      values.delete(id);
  }
  const result = () =>
    options.segments.map((segment, i) => ({
      ...segment,
      translation: values.get(ids[i]) || '',
    }));
  const checkCancellation = () => {
    try {
      options.signal?.throwIfAborted();
    } catch (error) {
      attachPartialTranslation(error, result());
      throw error;
    }
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    checkCancellation();
    const missing = options.segments.flatMap((s, i) =>
      clean(s.original || '') && !values.get(ids[i])
        ? [{ id: ids[i], original: s.original }]
        : []
    );
    if (!missing.length) return result();
    // Provider/auth/cancel failures propagate. They must never turn into source
    // text disguised as a completed translation.
    let response: string;
    try {
      response = await options.repair(missing);
      checkTranslationText(response);
    } catch (error) {
      attachPartialTranslation(error, result());
      throw error;
    }
    const repaired = parse(
      response,
      missing.map(m => m.id)
    );
    const suspect = korean
      ? suspiciousKoreanCues(options.segments, ids, repaired, response)
      : new Set<number>();
    for (const [id, text] of repaired)
      if (text && !suspect.has(id)) values.set(id, text);
    // A completed response still belongs to the user when cancellation races
    // its delivery. Preserve it without treating the operation as successful.
    checkCancellation();
  }
  const partial = result();
  if (partial.some(s => clean(s.original || '') && !clean(s.translation || '')))
    throw new IncompleteTranslationError(partial);
  return partial;
}
