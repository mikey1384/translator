import {
  GenerateSubtitlesOptions,
  GenerateProgressCallback,
  SrtSegment,
  TranslationReviewOutcome,
} from '@shared-types/app';
import log from 'electron-log';
import { FileManager } from '../file-manager.js';
import type { FFmpegContext } from '../ffmpeg-runner.js';
import { GenerateSubtitlesFullResult } from './types.js';
import { SubtitleProcessingError } from './errors.js';
import { prepareAudio } from './pipeline/prepare-audio.js';
import { transcribePass } from './pipeline/transcribe-pass.js';
import { assertTranscriptionAvailable } from '../ai-provider.js';
import { translatePass } from './pipeline/translate-pass.js';
import { planPendingReviewWindows } from './translation-batches.js';
import {
  translationReviewStatus,
  withTranslationReview,
} from '../../../shared/helpers/translation-review.js';
import { attachPartialTranslation } from './translation-coverage.js';
import { finalizePass } from './pipeline/finalize-pass.js';
import { parseSrt } from '../../../shared/helpers/index.js';
import { buildSrt } from '../../../shared/helpers/index.js';
import {
  ERROR_CODES,
  getExactAiModelDisplayName,
} from '../../../shared/constants/index.js';
import { scaleProgress, Stage } from './pipeline/progress.js';
import { describeTaskFailure } from '../../utils/task-failure.js';
import { reviewTranslationBatch, getReviewModel } from './translator.js';
import { createStageTimer, runWithConcurrencySerialFallback } from './utils.js';
import {
  isInsufficientCreditsError,
  isTranslationAdmissionLimitError,
  isProviderRateLimitError,
  shouldRetrySerialBatch,
} from './errors.js';
import {
  REVIEW_CONCURRENCY,
  ADMISSION_RETRY_DELAY_MS,
  ADMISSION_RETRY_MAX_ATTEMPTS,
  ADMISSION_RETRY_MAX_TOTAL_MS,
} from './constants.js';

export async function extractSubtitlesFromMedia({
  options,
  operationId,
  signal,
  progressCallback,
  services,
  preparedAudioPath = null,
  transcriptionEndSec,
}: {
  /** Audio already extracted by the caller (free-preview slice). */
  preparedAudioPath?: string | null;
  /** End of the source video or the shorter free preview. */
  transcriptionEndSec: number;
  options: GenerateSubtitlesOptions;
  operationId: string;
  signal: AbortSignal;
  progressCallback?: GenerateProgressCallback;
  services: {
    fileManager: FileManager;
    ffmpeg: FFmpegContext;
  };
}): Promise<GenerateSubtitlesFullResult> {
  if (!options) {
    options = { targetLanguage: 'original' } as GenerateSubtitlesOptions;
  }
  if (!options.videoPath) {
    throw new SubtitleProcessingError('Video path is required');
  }
  if (!services?.fileManager) {
    log.error('[subtitle-processing] Required services were not provided.');
    throw new SubtitleProcessingError(
      'Required services (fileManager) were not provided.'
    );
  }

  const { ffmpeg, fileManager } = services;

  const adaptedProgress: GenerateProgressCallback | undefined =
    progressCallback;

  let audioPath: string | null = null;
  const markStage = createStageTimer(operationId);

  try {
    // Transcription needs ElevenLabs Scribe; in API key mode without a usable
    // ElevenLabs key, fail before spending time extracting audio.
    assertTranscriptionAvailable();
    if (preparedAudioPath) {
      audioPath = preparedAudioPath;
    } else {
      const { audioPath: extractedAudioPath } = await prepareAudio({
        videoPath: options.videoPath,
        services: { ffmpeg },
        progressCallback: adaptedProgress ?? progressCallback,
        operationId,
        signal,
      });
      audioPath = extractedAudioPath;
    }
    markStage('prepare_audio');

    const { segments, speechIntervals, transcriptionEngine, detectedLanguage } =
      await transcribePass({
        groupFragments: true,
        audioPath: audioPath,
        sourceMediaPath: options.sourceMediaPath ?? options.videoPath,
        durableRecoverySeed: options.durableRecoverySeed,
        services: { ffmpeg },
        progressCallback: adaptedProgress ?? progressCallback,
        operationId,
        signal,
      });
    markStage('transcribe');

    const finalized = await finalizePass({
      freshTranscript: true,
      segments,
      mediaEndSec: transcriptionEndSec,
      speechIntervals,
      fileManager,
      progressCallback,
      operationId,
    });
    markStage('finalize');
    return { ...finalized, transcriptionEngine, detectedLanguage };
  } catch (error: any) {
    console.error(`[${operationId}] Error during subtitle generation:`, error);

    // A credit refusal is a failure with its own stage, never "cancelled".
    const failure = describeTaskFailure(error, { aborted: signal.aborted });
    progressCallback?.({
      percent: 100,
      stage: failure.stage,
      error: failure.error,
      cancelled: failure.cancelled,
    });
    if (failure.cancelled) {
      log.info(`[${operationId}] Process cancelled by user.`);
    }

    throw error;
  } finally {
    if (audioPath) {
      try {
        await fileManager.deleteFile(audioPath);
      } catch (cleanupError) {
        console.error(
          `Failed to delete temporary audio file ${audioPath}:`,
          cleanupError
        );
      }
    }
  }
}

export async function translateSubtitlesFromSrt({
  inputSegments,
  srtContent,
  targetLanguage,
  operationId,
  signal,
  progressCallback,
  fileManager,
  qualityTranslation,
  reviewOnly = false,
}: {
  inputSegments?: SrtSegment[];
  srtContent: string;
  targetLanguage: string;
  operationId: string;
  signal: AbortSignal;
  progressCallback?: GenerateProgressCallback;
  fileManager: FileManager;
  qualityTranslation?: boolean;
  reviewOnly?: boolean;
}): Promise<{
  subtitles: string;
  segments: SrtSegment[];
  review: TranslationReviewOutcome;
}> {
  if (
    inputSegments !== undefined &&
    (!Array.isArray(inputSegments) ||
      inputSegments.some(
        s =>
          !s ||
          typeof s.id !== 'string' ||
          !s.id ||
          typeof s.original !== 'string' ||
          !Number.isFinite(s.start) ||
          !Number.isFinite(s.end) ||
          s.start < 0 ||
          s.end < s.start
      ) ||
      new Set(inputSegments.map(s => s.id)).size !== inputSegments.length)
  ) {
    throw new Error('Invalid subtitle segments');
  }
  const segments = inputSegments?.map(s => ({ ...s })) ?? parseSrt(srtContent);

  const adaptedProgress: GenerateProgressCallback | undefined = progressCallback
    ? p => {
        const raw = typeof p.percent === 'number' ? p.percent : 0;
        const clamped = Math.max(0, Math.min(100, Math.round(raw)));
        progressCallback?.({ ...p, percent: clamped });
      }
    : undefined;

  const markStage = createStageTimer(operationId);

  if (
    reviewOnly &&
    (!inputSegments ||
      !qualityTranslation ||
      targetLanguage === 'original' ||
      segments.some(
        s =>
          translationReviewStatus(s, targetLanguage) === 'pending' &&
          !s.translation?.trim()
      ))
  ) {
    throw new Error('Review resume requires translated subtitle segments');
  }
  const translatedSegments = reviewOnly
    ? segments.map((segment, index) => ({ ...segment, index: index + 1 }))
    : await translatePass({
        segments,
        targetLang: targetLanguage,
        progressCallback: adaptedProgress ?? progressCallback,
        operationId,
        qualityTranslation: qualityTranslation ?? false,
        signal,
      });
  markStage('translate');

  // Optionally run review pass (skip when target is 'original')
  const reviewedSegments = translatedSegments.map(segment =>
    !reviewOnly && qualityTranslation && targetLanguage !== 'original'
      ? withTranslationReview(segment, targetLanguage, 'pending')
      : reviewOnly
        ? segment
        : { ...segment, translationReview: undefined }
  );
  let reviewFailure: TranslationReviewOutcome['reason'];
  if (targetLanguage !== 'original' && (qualityTranslation ?? false)) {
    try {
      const total = reviewedSegments.filter(
        s => translationReviewStatus(s, targetLanguage) !== undefined
      ).length;
      const windows = planPendingReviewWindows(
        reviewedSegments,
        targetLanguage
      );
      log.info(
        `[${operationId}] translation plan: phase=review cues=${total} requests=${windows.length} maxConcurrent=${REVIEW_CONCURRENCY}`
      );
      let done = reviewedSegments.filter(
        s => translationReviewStatus(s, targetLanguage) === 'complete'
      ).length;

      // Determine which model will be used for review and get display name.
      // This may be updated at runtime if we need to fall back (e.g., Anthropic unavailable).
      const formatReviewModelName = (model: string) =>
        getExactAiModelDisplayName(model);
      const reviewConfig = getReviewModel();
      let reviewModelName = formatReviewModelName(reviewConfig.model);
      let reviewConfigOverride: ReturnType<typeof getReviewModel> | null = null;

      const emitRangeStage = (
        startIndex: number,
        endIndex: number,
        completed: number,
        includePartial: boolean
      ) => {
        if (total === 0) return;
        const safeStartIndex = Math.max(0, Math.min(startIndex, total - 1));
        const safeEndExclusive = Math.max(safeStartIndex + 1, endIndex);
        const displayStart = Math.min(safeStartIndex + 1, total);
        const displayEnd = Math.min(
          Math.max(safeEndExclusive, displayStart),
          total
        );
        const stage = `__i18n__:reviewing_range:${displayStart}:${displayEnd}:${total}`;
        const reviewedRatio =
          total > 0 ? Math.min(Math.max(completed / total, 0), 1) : 0;
        const payload: any = {
          percent: scaleProgress(
            reviewedRatio * 100,
            Stage.TRANSLATE,
            Stage.REVIEW
          ),
          stage,
          phaseKey: 'review',
          current: completed,
          total,
          unit: 'segments',
          model: reviewModelName,
        };
        if (includePartial) {
          payload.partialSegments = reviewedSegments.map(s => ({ ...s }));
          payload.partialResult = buildSrt({
            segments: reviewedSegments,
            mode: 'dual',
          });
        }
        (adaptedProgress ?? progressCallback)?.(payload);
      };

      if (windows.length > 0) {
        emitRangeStage(windows[0].start, windows[0].end, done, true);
      }

      // Review batches run concurrently; before-context for a batch whose
      // predecessor is still in flight falls back to the draft translation.
      await runWithConcurrencySerialFallback({
        taskCount: windows.length,
        concurrency: REVIEW_CONCURRENCY,
        // A balance that funds one review call may succeed sequentially. The
        // same applies to server admission slots and BYO provider rate tiers.
        isDeferrable: err =>
          (String((err as any)?.message || err || '').includes(
            ERROR_CODES.INSUFFICIENT_CREDITS
          ) ||
            isTranslationAdmissionLimitError(err) ||
            isProviderRateLimitError(err)) &&
          !signal?.aborted,
        serialRetry: {
          // A serial-phase 402 is final; only admission and rate limits wait.
          shouldRetry: err => shouldRetrySerialBatch(err, signal),
          delayMs: ADMISSION_RETRY_DELAY_MS,
          delayMsFor: err => {
            const retryAfterSec = (err as any)?.retryAfterSec;
            return typeof retryAfterSec === 'number' && retryAfterSec > 0
              ? retryAfterSec * 1000
              : undefined;
          },
          maxAttempts: ADMISSION_RETRY_MAX_ATTEMPTS,
          maxTotalDelayMs: ADMISSION_RETRY_MAX_TOTAL_MS,
          signal,
        },
        onFallback: count =>
          log.info(
            `[${operationId}] concurrency backpressure (credits/admission); retrying ${count} review batches sequentially`
          ),
        runTask: async taskIndex => {
          const { start, end, contextStart, contextEnd } = windows[taskIndex];
          emitRangeStage(start, end, done, false);
          const contextBefore = reviewedSegments.slice(contextStart, start);
          const contextAfter = reviewedSegments.slice(end, contextEnd);
          const batch = {
            segments: reviewedSegments.slice(start, end),
            startIndex: start,
            endIndex: end,
            targetLang: targetLanguage,
            contextBefore,
            contextAfter,
          } as any;

          if (signal?.aborted)
            throw new DOMException('Operation cancelled', 'AbortError');

          // A failed review never counts as reviewed. The pool settles its
          // active siblings before the outer handler preserves their work.
          const reviewed = await reviewTranslationBatch({
            batch,
            operationId,
            signal,
            initialReviewConfig: reviewConfigOverride ?? undefined,
            onModelFallback: fallbackModel => {
              reviewConfigOverride = { model: fallbackModel };
              const fallbackName = formatReviewModelName(fallbackModel);
              const displayName = `${fallbackName} (fallback)`;
              if (displayName !== reviewModelName) {
                reviewModelName = displayName;
                emitRangeStage(start, end, done, false);
              }
            },
          });
          // splice results back in place
          for (let i = 0; i < reviewed.length; i++) {
            reviewedSegments[start + i] = reviewed[i];
          }
          if (signal.aborted)
            throw new DOMException('Operation cancelled', 'AbortError');
          done = reviewedSegments.filter(
            s => translationReviewStatus(s, targetLanguage) === 'complete'
          ).length;
          emitRangeStage(start, end, done, true);
        },
      });
    } catch (reviewErr: any) {
      if (signal?.aborted || reviewErr?.name === 'AbortError') {
        attachPartialTranslation(reviewErr, reviewedSegments);
        throw reviewErr;
      }
      reviewFailure = isInsufficientCreditsError(reviewErr)
        ? 'insufficient_credits'
        : 'provider_error';
      log.warn(
        `[translateSubtitles] Quality review incomplete: ${reviewErr?.message || reviewErr}`
      );
    }
    markStage('review');
  }

  const finalized = await finalizePass({
    segments: reviewedSegments,
    speechIntervals: [],
    fileManager,
    preserveTimings: reviewOnly,
    // The final review outcome is determined from the finalized cue state.
    // Never send a generic success event for an incomplete quality review.
    progressCallback: p => {
      if (p.phaseKey !== 'completed')
        (adaptedProgress ?? progressCallback)?.(p);
    },
    operationId,
  });
  markStage('finalize');
  const statuses = finalized.segments.map(s =>
    translationReviewStatus(s, targetLanguage)
  );
  const total = statuses.filter(Boolean).length;
  const completed = statuses.filter(status => status === 'complete').length;
  const review: TranslationReviewOutcome = {
    status:
      qualityTranslation && targetLanguage !== 'original'
        ? completed === total
          ? 'complete'
          : 'incomplete'
        : 'not_requested',
    completed,
    total,
    ...(completed < total ? { reason: reviewFailure ?? 'provider_error' } : {}),
  };
  (adaptedProgress ?? progressCallback)?.({
    percent: 100,
    stage:
      review.status === 'incomplete'
        ? '__i18n__:translationReview.incomplete'
        : 'Processing complete!',
    phaseKey:
      review.status === 'incomplete' ? 'review_incomplete' : 'completed',
    partialResult: finalized.subtitles,
    partialSegments: finalized.segments,
    current:
      review.status === 'incomplete' ? completed : finalized.segments.length,
    total: review.status === 'incomplete' ? total : finalized.segments.length,
    unit: 'segments',
  });
  return {
    subtitles: finalized.subtitles,
    segments: finalized.segments,
    review,
  };
}
