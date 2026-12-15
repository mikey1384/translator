import { easeTranscriptTiming } from '../transcript-readability.js';
import { GenerateProgressCallback, SrtSegment } from '@shared-types/app';
import { FileManager } from '../../file-manager.js';
import { GenerateSubtitlesFullResult } from '../types.js';

import { buildSrt } from '../../../../shared/helpers/index.js';
import { Stage, scaleProgress } from './progress.js';

function joinCueText(values: Array<string | undefined>): string {
  return values
    .map(value => String(value || '').trim())
    .filter(Boolean)
    .join(' ');
}

export function mergeZeroDurationSubtitleSegments(
  segments: SrtSegment[]
): SrtSegment[] {
  const candidates = segments.map(segment => ({ ...segment }));
  const merged: SrtSegment[] = [];

  const mergeGroup = (
    target: SrtSegment,
    group: SrtSegment[],
    strategy: 'prepend' | 'append'
  ) => {
    target.translationReview ??= group.find(
      segment => segment.translationReview
    )?.translationReview;
    const groupOriginals = group.map(segment => segment.original);
    target.original =
      strategy === 'prepend'
        ? joinCueText([...groupOriginals, target.original])
        : joinCueText([target.original, ...groupOriginals]);
    const groupTranslations = group.map(segment => segment.translation);
    target.translation =
      strategy === 'prepend'
        ? joinCueText([...groupTranslations, target.translation])
        : joinCueText([target.translation, ...groupTranslations]);
    // Word offsets belong to the removed cue boundaries and are no longer a
    // truthful timing source after text is merged into the surviving cue.
    target.words = [];
  };

  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const repairable =
      Number.isFinite(candidate.start) &&
      candidate.start >= 0 &&
      Number.isFinite(candidate.end) &&
      candidate.end === candidate.start;
    if (!repairable) {
      merged.push(candidate);
      continue;
    }

    const group = [candidate];
    while (index + 1 < candidates.length) {
      const next = candidates[index + 1];
      if (
        !Number.isFinite(next.start) ||
        !Number.isFinite(next.end) ||
        next.start !== candidate.start ||
        next.end !== next.start
      ) {
        break;
      }
      group.push(next);
      index += 1;
    }

    const next = candidates[index + 1];
    if (
      next &&
      Number.isFinite(next.start) &&
      Number.isFinite(next.end) &&
      next.start === candidate.start &&
      next.end > next.start
    ) {
      const survivor = { ...next };
      mergeGroup(survivor, group, 'prepend');
      merged.push(survivor);
      index += 1;
      continue;
    }

    const previous = merged.at(-1);
    if (previous) {
      mergeGroup(previous, group, 'append');
      continue;
    }

    // Retain an all-degenerate transcript so a later validator fails closed
    // instead of silently discarding the provider's text.
    merged.push(...group);
  }

  merged.forEach((segment, index) => {
    segment.index = index + 1;
  });
  return merged;
}

export function normalizeSubtitleSegments(
  segments: SrtSegment[],
  mediaEndSec?: number
): SrtSegment[] {
  // Clone, normalize numeric times, and sort
  const items = (segments ?? [])
    .map((s, idx) => ({
      ...s,
      index: idx + 1,
      start: Number(s.start ?? 0),
      end: Number(s.end ?? 0),
    }))
    .sort((a, b) => a.start - b.start)
    .map(s => ({ ...s }));

  // Policy constants
  const MIN_DISPLAY_SEC = 3.0; // prefer at least this long, without clashing
  const JOIN_GAP_LT_SEC = 5.0; // join gaps strictly less than this

  // Forward normalization pass:
  // - ensure non-overlap and ordering
  // - join small gaps (< 5s) by extending previous to next.start
  // - prefer three seconds of display without moving a later cue
  for (let i = 0; i < items.length; i++) {
    const prev = i > 0 ? items[i - 1] : null;
    const cur = items[i];
    const next = i + 1 < items.length ? items[i + 1] : null;

    // Avoid cumulative drift:
    // If cues overlap, trim the previous cue instead of pushing the current cue forward.
    // Pushing starts forward can accumulate small overlaps into minutes of drift on long videos.
    if (prev && prev.end > cur.start) {
      prev.end = Math.max(prev.start, cur.start);
    }

    // Always keep cue durations non-negative.
    if (cur.end < cur.start) {
      cur.end = cur.start;
    }

    // Join small visible gaps between prev and cur
    if (prev) {
      const gap = cur.start - prev.end;
      if (gap > 0 && gap < JOIN_GAP_LT_SEC) {
        prev.end = cur.start; // fill the gap exactly
      }
    }

    const desiredEnd = cur.start + MIN_DISPLAY_SEC;
    if (!next) {
      // A translation can run on an SRT alone. Without a known boundary,
      // keep its final timestamp instead of padding it past the video.
      if (
        mediaEndSec != null &&
        Number.isFinite(mediaEndSec) &&
        mediaEndSec > cur.start
      ) {
        cur.end = Math.min(mediaEndSec, Math.max(cur.end, desiredEnd));
      }
    } else if (cur.end < desiredEnd) {
      cur.end =
        next.start >= desiredEnd ? desiredEnd : Math.min(cur.end, next.start);
    }
  }

  // Second pass: after pushes, re-apply gap join to catch new small gaps
  for (let i = 0; i + 1 < items.length; i++) {
    const a = items[i];
    const b = items[i + 1];
    const gap = b.start - a.end;
    if (gap > 0 && gap < JOIN_GAP_LT_SEC) {
      a.end = b.start;
    }
  }

  return mergeZeroDurationSubtitleSegments(items);
}

export async function finalizePass({
  segments,
  speechIntervals,
  progressCallback,
  freshTranscript = false,
  preserveTimings = false,
  mediaEndSec,
}: {
  segments: void | SrtSegment[];
  speechIntervals: Array<{ start: number; end: number }>;
  fileManager: FileManager;
  progressCallback?: GenerateProgressCallback;
  operationId?: string;
  freshTranscript?: boolean;
  preserveTimings?: boolean;
  mediaEndSec?: number;
}): Promise<GenerateSubtitlesFullResult> {
  progressCallback?.({
    percent: scaleProgress(0, Stage.REVIEW, Stage.FINAL),
    stage: 'Applying final adjustments',
    phaseKey: 'finalize',
  });

  const normalized = preserveTimings
    ? ((segments ?? []) as SrtSegment[]).map(segment => ({ ...segment }))
    : normalizeSubtitleSegments((segments ?? []) as SrtSegment[], mediaEndSec);

  const items =
    freshTranscript && !preserveTimings
      ? easeTranscriptTiming(normalized)
      : normalized;
  const finalSrtContent = buildSrt({ segments: items, mode: 'dual' });

  // Both consumers return the SRT in their IPC result and persist it in the
  // subtitle document library. An unowned scratch copy is unnecessary and
  // would retain plaintext after a video moves into a private folder.
  progressCallback?.({
    percent: scaleProgress(100, Stage.FINAL, Stage.END),
    stage: 'Processing complete!',
    phaseKey: 'completed',
    partialResult: finalSrtContent,
    partialSegments: items,
    current: items.length,
    total: items.length,
    unit: 'segments',
  });

  return {
    subtitles: finalSrtContent,
    segments: items,
    speechIntervals: speechIntervals,
    tempFileSaved: false,
  };
}
