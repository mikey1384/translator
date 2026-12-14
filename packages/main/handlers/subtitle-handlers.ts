import {
  withTranslationReview,
  translationReviewStatus,
} from '../../shared/helpers/translation-review.js';
import { isInsufficientCreditsError } from '../services/subtitle-processing/errors.js';
import {
  buildEditorialReframeGraph,
  validateHighlightEditorialPlan,
} from '../../shared/helpers/highlight-editorial.js';
import { renderOperationPathToken } from '../utils/render-operation-id.js';
import { resolveClipRanges } from '../../shared/helpers/highlight-clips.js';
import path from 'path';
import fs from 'fs/promises';
import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import type { Stats } from 'fs';
import { IpcMainInvokeEvent } from 'electron';
import log from 'electron-log';
import { FileManager } from '../services/file-manager.js';
import {
  extractSubtitlesFromMedia,
  translateSubtitlesFromSrt,
} from '../services/subtitle-processing/index.js';
import {
  getReviewModel,
  translateBatch,
  reviewTranslationBatch,
} from '../services/subtitle-processing/translator.js';
import type { ReviewBatch } from '../services/subtitle-processing/types.js';
import {
  trackTranscriptionFunnelEvent,
  trackDubbingFunnelEvent,
  trackSummaryFunnelEvent,
  trackMergeFunnelEvent,
} from '../services/product-analytics.js';
import { classifyTranscriptionOutcome } from '../services/transcription-funnel.js';
import { classifyDubbingOutcome } from '../services/dubbing-funnel.js';
import { classifySummaryOutcome } from '../services/summary-funnel.js';
import { classifyMergeOutcome } from '../services/merge-funnel.js';
import {
  GenerateProgressCallback,
  GenerateSubtitlesOptions,
  DubSegmentPayload,
  DubSubtitlesOptions,
  SrtSegment,
  TranslationReviewOutcome,
  TranscriptHighlight,
  HighlightAspectMode,
  HighlightCutProgress,
  CombinedHighlightCutProgress,
  CutCombinedHighlightsRequest,
  CutCombinedHighlightsResult,
} from '@shared-types/app';
import {
  addSubtitle,
  consumeCancelMarker,
  registerAutoCancel,
  finish as registryFinish,
} from '../active-processes.js';
import {
  ERROR_CODES,
  getExactAiModelDisplayName,
} from '../../shared/constants/index.js';
import type { FFmpegContext, VideoMeta } from '../services/ffmpeg-runner.js';
import {
  extractAudioSegment,
  mkTempAudioName,
} from '../services/subtitle-processing/audio-extractor.js';
import { transcribePass } from '../services/subtitle-processing/pipeline/transcribe-pass.js';
import { generateTranscriptSummary } from '../services/subtitle-processing/summarizer.js';
import { generateDubbedMedia } from '../services/dubber.js';
import { describeTaskFailure } from '../utils/task-failure.js';
import { runWithJobDetails } from '../services/job-details.js';
import {
  siteNameFromUrl,
  type JobContext,
} from '../../shared/helpers/job-details.js';
import { synthesizeDub as synthesizeDubAi } from '../services/ai-provider.js';
import {
  buildVerticalReframeFilter,
  createVerticalReframePlan,
} from '../services/highlight-smart-reframe.js';
import {
  detectSpeechIntervals,
  normalizeSpeechIntervals,
  mergeAdjacentIntervals,
  chunkSpeechInterval,
} from '../services/subtitle-processing/audio-chunker.js';

let fileManagerInstance: FileManager | null = null;
let ffmpegCtx: FFmpegContext | null = null;

interface SubtitleHandlerServices {
  ffmpeg: FFmpegContext;
  fileManager: FileManager;
}

export function initializeSubtitleHandlers(
  services: SubtitleHandlerServices
): void {
  if (!services || !services.ffmpeg || !services.fileManager) {
    throw new Error(
      '[subtitle-handlers] Required services (ffmpeg, fileManager) not provided.'
    );
  }
  ffmpegCtx = services.ffmpeg;
  fileManagerInstance = services.fileManager;

  log.info('[handlers/subtitle-handlers.ts] Initialized!');
}

async function assertSourceVideoAccessible(
  videoPath: string,
  operationId: string
): Promise<void> {
  try {
    await fs.access(videoPath);
  } catch (error) {
    log.warn(
      `[${operationId}] Source video is unavailable: ${videoPath}`,
      error
    );
    throw new Error(ERROR_CODES.SOURCE_VIDEO_UNAVAILABLE);
  }
}

/**
 * Delete a temp file with retry logic for locked files (common on Windows).
 * Silently succeeds if file doesn't exist.
 */
async function safeDeleteTempFile(
  filePath: string,
  retries = 3,
  delayMs = 100
): Promise<void> {
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      await fs.unlink(filePath);
      return; // Success
    } catch (err: any) {
      if (err.code === 'ENOENT') return; // File already gone
      if (attempt < retries - 1) {
        await new Promise(r => setTimeout(r, delayMs * (attempt + 1)));
      } else {
        log.warn(
          `[safeDeleteTempFile] Failed to delete ${filePath} after ${retries} attempts: ${err.message}`
        );
      }
    }
  }
}

function buildDurableTranscriptionRecoverySeed({
  sourceIdentity,
  start,
  end,
  mode,
}: {
  sourceIdentity: string;
  start: number;
  end: number;
  mode: 'slice-fill' | 'remaining' | 'preview';
}): string {
  return [
    'durable-transcription-range-v1',
    sourceIdentity,
    mode,
    start.toFixed(3),
    end.toFixed(3),
  ].join('\n');
}

async function resolveDurableTranscriptionSourceIdentity({
  videoPath,
  sourceUrl,
}: {
  videoPath: string;
  sourceUrl?: string | null;
}): Promise<string> {
  const normalizedSourceUrl = String(sourceUrl || '').trim();
  if (normalizedSourceUrl) {
    return ['durable-transcription-source-url-v1', normalizedSourceUrl].join(
      '\n'
    );
  }
  const resolvedVideoPath = path.resolve(videoPath);
  try {
    const videoStats = await fs.stat(resolvedVideoPath);
    return [
      'durable-transcription-source-path-v2',
      resolvedVideoPath,
      String(videoStats.size),
      String(Math.round(videoStats.mtimeMs)),
    ].join('\n');
  } catch {
    return ['durable-transcription-source-path-v1', resolvedVideoPath].join(
      '\n'
    );
  }
}

function checkServicesInitialized(): {
  ffmpeg: FFmpegContext;
  fileManager: FileManager;
} {
  if (!ffmpegCtx || !fileManagerInstance) {
    throw new Error('[subtitle-handlers] Services not initialized before use.');
  }
  return {
    ffmpeg: ffmpegCtx,
    fileManager: fileManagerInstance,
  };
}

const SHORT_CLIP_WIDTH = 1080;
const SHORT_CLIP_HEIGHT = 1920;
const HIGHLIGHT_VIDEO_PRESET = 'superfast';
const HIGHLIGHT_VIDEO_CRF = 23;
// Hardware encode on Apple Silicon with explicit constant quality (-q:v,
// 1-100) so output never depends on VideoToolbox's auto bitrate; -allow_sw
// lets VideoToolbox fall back to its software encoder instead of erroring.
// Intel Macs keep libx264: their VT hardware doesn't support constant
// quality and its auto-bitrate behavior is the least predictable.
const HIGHLIGHT_VIDEO_VT_QUALITY = 65; // ≈ visually comparable to CRF 23
const HIGHLIGHT_VIDEO_X264_ARGS = [
  '-c:v',
  'libx264',
  '-preset',
  HIGHLIGHT_VIDEO_PRESET,
  '-crf',
  String(HIGHLIGHT_VIDEO_CRF),
];
const HIGHLIGHT_VIDEO_ENCODER_ARGS =
  process.platform === 'darwin' && process.arch === 'arm64'
    ? [
        '-c:v',
        'h264_videotoolbox',
        '-q:v',
        String(HIGHLIGHT_VIDEO_VT_QUALITY),
        '-allow_sw',
        '1',
      ]
    : HIGHLIGHT_VIDEO_X264_ARGS;

/**
 * Run a highlight encode; if the VideoToolbox invocation fails (e.g. no
 * encoding session available), retry once with libx264 so exports that
 * always succeeded pre-VideoToolbox keep succeeding. Cancellations rethrow.
 */
async function runHighlightEncode(
  ffmpeg: FFmpegContext,
  args: string[],
  runOpts: {
    operationId: string;
    signal?: AbortSignal;
    totalDuration?: number;
    progress?: (pct: number) => void;
  }
): Promise<void> {
  try {
    await ffmpeg.run(args, runOpts);
  } catch (err: any) {
    const vtIndex = args.indexOf('h264_videotoolbox');
    if (
      vtIndex === -1 ||
      runOpts.signal?.aborted ||
      err?.name === 'AbortError'
    ) {
      throw err;
    }
    const encoderStart = vtIndex - 1; // the preceding '-c:v'
    const fallbackArgs = [
      ...args.slice(0, encoderStart),
      ...HIGHLIGHT_VIDEO_X264_ARGS,
      ...args.slice(encoderStart + HIGHLIGHT_VIDEO_ENCODER_ARGS.length),
    ];
    log.warn(
      `[${runOpts.operationId}] VideoToolbox encode failed (${err?.message || err}); retrying with libx264.`
    );
    await ffmpeg.run(fallbackArgs, runOpts);
  }
}
type ResolvedHighlightAspectMode =
  | 'original'
  | 'vertical_reframe'
  | 'vertical_fit';

function isVideoAlreadyVertical(meta: VideoMeta | null): boolean {
  if (!meta || !meta.width || !meta.height) return false;
  const ratio = meta.height / Math.max(meta.width, 1);
  return ratio >= 1.2;
}

function resolveHighlightAspectMode(
  aspectMode: HighlightAspectMode | null | undefined
): ResolvedHighlightAspectMode {
  if (aspectMode === 'original') return 'original';
  if (aspectMode === 'vertical_fit') return 'vertical_fit';
  return 'vertical_reframe';
}

function shouldApplyVerticalHighlightTransform(
  aspectMode: ResolvedHighlightAspectMode,
  videoMeta: VideoMeta | null
): boolean {
  if (aspectMode === 'original') return false;
  if (aspectMode === 'vertical_fit') return true;
  return !isVideoAlreadyVertical(videoMeta);
}

function buildLegacyVerticalPadFilter(): string {
  return `scale=${SHORT_CLIP_WIDTH}:-2:force_original_aspect_ratio=decrease:flags=fast_bilinear,pad=${SHORT_CLIP_WIDTH}:${SHORT_CLIP_HEIGHT}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`;
}

function isOperationCancelledError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' || error.message === 'Operation cancelled')
  );
}

async function createVerticalReframePlanOrNull({
  operationId,
  contextLabel,
  ...options
}: {
  operationId: string;
  contextLabel: string;
} & Parameters<typeof createVerticalReframePlan>[0]): Promise<
  Awaited<ReturnType<typeof createVerticalReframePlan>>
> {
  try {
    return await createVerticalReframePlan({
      ...options,
      operationId,
    });
  } catch (error) {
    if (isOperationCancelledError(error)) {
      throw error;
    }
    log.warn(
      `[${operationId}] ${contextLabel} smart vertical reframe failed, falling back to padded portrait filter`,
      error
    );
    return null;
  }
}

export async function handleGenerateSubtitles(
  event: IpcMainInvokeEvent,
  options: GenerateSubtitlesOptions,
  operationId: string
): Promise<{
  transcriptionCoverage?: import('@shared-types/app').TranscriptionCoverage;
  partialSegments?: SrtSegment[];
  success: boolean;
  subtitles?: string;
  segments?: SrtSegment[];
  cancelled?: boolean;
  blockedReason?: 'insufficient_credits';
  error?: string;
  operationId: string;
  transcriptionEngine?: 'elevenlabs' | 'whisper' | null;
}> {
  const { ffmpeg, fileManager } = checkServicesInitialized();

  log.info(`[handleGenerateSubtitles] Starting. Operation ID: ${operationId}`);

  void trackTranscriptionFunnelEvent('transcription_started');

  let tempVideoPath: string | null = null;
  const finalOptions = { ...options };
  const controller = new AbortController();

  registerAutoCancel(operationId, event.sender, () => controller.abort());

  addSubtitle(operationId, controller);

  try {
    const requestedSourceMediaPath = String(
      finalOptions.sourceMediaPath || finalOptions.videoPath || ''
    ).trim();
    if (requestedSourceMediaPath) {
      finalOptions.sourceMediaPath = path.normalize(requestedSourceMediaPath);
    }

    tempVideoPath = await maybeWriteTempVideo({
      finalOptions,
    });
    if (!finalOptions.videoPath) {
      throw new Error('Video path is required');
    }
    finalOptions.videoPath = path.normalize(finalOptions.videoPath);
    if (!finalOptions.sourceMediaPath && !tempVideoPath) {
      finalOptions.sourceMediaPath = finalOptions.videoPath;
    }
    await assertSourceVideoAccessible(finalOptions.videoPath, operationId);
    const sourceDurationSec = await ffmpeg.getMediaDuration(
      finalOptions.videoPath,
      controller.signal
    );

    const progressCallback: GenerateProgressCallback = progress => {
      event.sender.send('generate-subtitles-progress', {
        ...progress,
        operationId,
      });
    };

    // Free preview: cut the opening slice first. Its recovery key names the
    // range, so a later full run can never pick the preview up as finished.
    let previewAudioPath: string | null = null;
    const previewEndSec = Number(finalOptions.previewEndSec);
    if (Number.isFinite(previewEndSec) && previewEndSec > 0) {
      const sourceIdentity = await resolveDurableTranscriptionSourceIdentity({
        videoPath: finalOptions.sourceMediaPath || finalOptions.videoPath,
      });
      const baseName = mkTempAudioName(`${operationId}_preview`);
      previewAudioPath = path.isAbsolute(baseName)
        ? baseName
        : path.join(ffmpeg.tempDir, baseName);
      progressCallback({
        percent: 5,
        stage: 'Extracting audio segment...',
        phaseKey: 'prepare_audio',
      });
      await extractAudioSegment(ffmpeg, {
        input: finalOptions.videoPath,
        output: previewAudioPath,
        start: 0,
        duration: previewEndSec,
        operationId,
        signal: controller.signal,
      });
      finalOptions.durableRecoverySeed = buildDurableTranscriptionRecoverySeed({
        sourceIdentity,
        start: 0,
        end: previewEndSec,
        mode: 'preview',
      });
    }

    const transcriptionEndSec = previewAudioPath
      ? Math.min(previewEndSec, sourceDurationSec)
      : sourceDurationSec;
    const result = await runWithJobDetails(
      {
        ...finalOptions.jobContext,
        sourceLanguage:
          finalOptions.sourceLang || finalOptions.jobContext?.sourceLanguage,
        // Transcription asks for "original"; the language the user has
        // chosen to translate into comes from the job context.
        targetLanguage:
          finalOptions.targetLanguage &&
          finalOptions.targetLanguage !== 'original'
            ? finalOptions.targetLanguage
            : finalOptions.jobContext?.targetLanguage,
        // The whole video, even when only a free preview is transcribed.
        videoSeconds: sourceDurationSec,
      },
      () =>
        extractSubtitlesFromMedia({
          preparedAudioPath: previewAudioPath,
          transcriptionEndSec,
          options: finalOptions,
          operationId,
          signal: controller.signal,
          progressCallback,
          services: { ffmpeg, fileManager },
        })
    );

    await cleanupTempFile(tempVideoPath);

    const successResult = {
      success: true,
      transcriptionCoverage: {
        durationSec: sourceDurationSec,
        endSec: transcriptionEndSec,
      },
      subtitles: result.subtitles,
      segments: result.segments,
      transcriptionEngine: result.transcriptionEngine ?? null,
      detectedLanguage: result.detectedLanguage,
      operationId,
    };
    void trackTranscriptionFunnelEvent(
      classifyTranscriptionOutcome(successResult)
    );
    return successResult;
  } catch (error: any) {
    log.error(`[${operationId}] Error generating subtitles:`, error);

    const failure = describeTaskFailure(error, {
      aborted: controller.signal.aborted,
    });
    if (tempVideoPath && !failure.cancelled) {
      await cleanupTempFile(tempVideoPath);
    }

    event.sender.send('generate-subtitles-progress', {
      percent: 100,
      stage: failure.stage,
      error: failure.error,
      cancelled: failure.cancelled,
      operationId,
    });
    const errorResult = {
      partialSegments: Array.isArray(error?.partialSegments)
        ? error.partialSegments
        : undefined,
      success: false,
      cancelled: failure.cancelled,
      blockedReason: failure.insufficientCredits
        ? ('insufficient_credits' as const)
        : undefined,
      error: failure.error,
      operationId,
    };
    void trackTranscriptionFunnelEvent(
      classifyTranscriptionOutcome(errorResult)
    );
    return errorResult;
  } finally {
    registryFinish(operationId);
  }

  async function maybeWriteTempVideo({
    finalOptions,
  }: {
    finalOptions: GenerateSubtitlesOptions;
  }): Promise<string | null> {
    const inlineVideoFileData = (finalOptions as any).videoFileData;
    const inlineVideoFileName = String(
      (finalOptions as any).videoFileName || 'uploaded_video'
    ).trim();
    if (inlineVideoFileData) {
      const safeName = inlineVideoFileName.replace(/[^a-zA-Z0-9_.-]/g, '_');
      const tempVideoPath = path.join(
        ffmpegCtx!.tempDir,
        `temp_generate_${Date.now()}_${safeName}`
      );

      const buffer = Buffer.from(inlineVideoFileData as ArrayBuffer);
      await fs.writeFile(tempVideoPath, buffer);

      finalOptions.videoPath = tempVideoPath;
      delete (finalOptions as any).videoFileData;
      delete (finalOptions as any).videoFileName;

      return tempVideoPath;
    }

    if (finalOptions.videoFile) {
      const safeName = finalOptions.videoFile.name.replace(
        /[^a-zA-Z0-9_.-]/g,
        '_'
      );
      const tempVideoPath = path.join(
        ffmpegCtx!.tempDir,
        `temp_generate_${Date.now()}_${safeName}`
      );

      const buffer = Buffer.from(await finalOptions.videoFile.arrayBuffer());
      await fs.writeFile(tempVideoPath, buffer);

      finalOptions.videoPath = tempVideoPath;
      delete finalOptions.videoFile;

      return tempVideoPath;
    }
    return null;
  }

  async function cleanupTempFile(tempVideoPath: string | null) {
    if (!tempVideoPath) return;
    try {
      await fs.unlink(tempVideoPath);
    } catch (err) {
      log.warn(`Failed to delete temp video file: ${tempVideoPath}`, err);
    }
  }
}

export async function handleTranslateSubtitles(
  event: IpcMainInvokeEvent,
  options: {
    segments?: SrtSegment[];
    subtitles: string;
    sourceLanguage?: string;
    targetLanguage: string;
    qualityTranslation?: boolean;
    reviewOnly?: boolean;
    jobContext?: JobContext;
  },
  operationId: string
): Promise<{
  success: boolean;
  translatedSubtitles?: string;
  translatedSegments?: SrtSegment[];
  review?: TranslationReviewOutcome;
  partialSegments?: SrtSegment[];
  cancelled?: boolean;
  blockedReason?: 'insufficient_credits';
  error?: string;
  operationId: string;
}> {
  const { ffmpeg, fileManager } = checkServicesInitialized();
  void ffmpeg; // not used for pure text translation
  void fileManager; // not used for pure text translation

  try {
    const controller = new AbortController();
    registerAutoCancel(operationId, event.sender, () => controller.abort());
    addSubtitle(operationId, controller);

    const result = await runWithJobDetails(
      {
        ...options.jobContext,
        sourceLanguage:
          options.sourceLanguage || options.jobContext?.sourceLanguage,
        targetLanguage: options.targetLanguage,
      },
      () =>
        translateSubtitlesFromSrt({
          inputSegments: options.segments,
          srtContent: options.subtitles,
          targetLanguage: options.targetLanguage,
          operationId,
          signal: controller.signal,
          progressCallback: progress => {
            event.sender.send('generate-subtitles-progress', {
              ...progress,
              operationId,
            });
          },
          fileManager,
          qualityTranslation: options.qualityTranslation,
          reviewOnly: options.reviewOnly,
        })
    );

    return {
      success: true,
      translatedSubtitles: result.subtitles,
      translatedSegments: result.segments,
      review: result.review,
      operationId,
    };
  } catch (error: any) {
    const failure = describeTaskFailure(error);
    // Emit a final progress event so renderer updates status appropriately
    try {
      event.sender.send('generate-subtitles-progress', {
        percent: 100,
        stage: failure.stage,
        error: failure.error,
        cancelled: failure.cancelled,
        operationId,
      });
    } catch (cbErr: any) {
      log.debug(
        `[${operationId}] Progress callback failed: ${cbErr?.message || cbErr}`
      );
    }
    return {
      success: false,
      cancelled: failure.cancelled,
      blockedReason: failure.insufficientCredits
        ? 'insufficient_credits'
        : undefined,
      error: failure.error,
      partialSegments: Array.isArray(error?.partialSegments)
        ? error.partialSegments
        : undefined,
      operationId,
    };
  } finally {
    registryFinish(operationId);
  }
}

export async function handleDubSubtitles(
  event: IpcMainInvokeEvent,
  options: DubSubtitlesOptions,
  operationId: string
): Promise<{
  success: boolean;
  audioPath?: string;
  videoPath?: string;
  cancelled?: boolean;
  error?: string;
  operationId: string;
}> {
  const { ffmpeg, fileManager } = checkServicesInitialized();

  if (!Array.isArray(options?.segments) || options.segments.length === 0) {
    const errorResult = {
      success: false,
      error: 'No subtitle segments provided',
      operationId,
    };
    void trackDubbingFunnelEvent(classifyDubbingOutcome(errorResult));
    return errorResult;
  }

  void trackDubbingFunnelEvent('dubbing_started');

  const controller = new AbortController();
  registerAutoCancel(operationId, event.sender, () => controller.abort());
  addSubtitle(operationId, controller);

  let normalizedVideoPath: string | null = options.videoPath ?? null;
  if (normalizedVideoPath) {
    normalizedVideoPath = path.normalize(normalizedVideoPath);
    try {
      await assertSourceVideoAccessible(normalizedVideoPath, operationId);
    } catch (err) {
      log.warn(
        `[${operationId}] Provided video path is not accessible: ${normalizedVideoPath}`,
        err
      );
      normalizedVideoPath = null;
    }
  }

  if (!normalizedVideoPath) {
    const errorResult = {
      success: false,
      error: ERROR_CODES.SOURCE_VIDEO_UNAVAILABLE,
      operationId,
    };
    void trackDubbingFunnelEvent(classifyDubbingOutcome(errorResult));
    return errorResult;
  }

  const progressCallback: GenerateProgressCallback = progress => {
    try {
      event.sender.send('dub-subtitles-progress', {
        ...progress,
        operationId,
      });
    } catch (err) {
      log.warn(`[${operationId}] Failed to emit dubbing progress`, err);
    }
  };

  try {
    progressCallback({
      percent: 10,
      stage: 'Detecting speech segments...',
      operationId,
    });

    const preparedSegments = await buildDubSegmentsFromSpeech({
      sourceSegments: options.segments ?? [],
      videoPath: normalizedVideoPath,
      ffmpeg,
      signal: controller.signal,
      operationId,
    });

    if (!preparedSegments.length) {
      throw new Error('No dialogue detected for dubbing.');
    }

    progressCallback({
      percent: 18,
      stage: `Preparing ${preparedSegments.length} voice clips...`,
      operationId,
    });

    const result = await generateDubbedMedia({
      segments: preparedSegments,
      videoPath: normalizedVideoPath,
      voice: options.voice,
      quality: options.quality,
      ambientMix: options.ambientMix,
      operationId,
      signal: controller.signal,
      progressCallback,
      fileManager,
      ffmpeg,
    });

    progressCallback({
      percent: 100,
      stage: 'Dub generation complete',
      operationId,
    });

    const successResult = {
      success: true,
      audioPath: result.audioPath,
      videoPath: result.videoPath,
      operationId,
    };
    void trackDubbingFunnelEvent(classifyDubbingOutcome(successResult));
    return successResult;
  } catch (error: any) {
    const failure = describeTaskFailure(error, {
      aborted: controller.signal.aborted,
    });

    progressCallback({
      percent: 100,
      stage: failure.stage,
      operationId,
      error: failure.error,
      cancelled: failure.cancelled,
    });

    const errorResult = {
      success: false,
      cancelled: failure.cancelled,
      error: failure.error,
      operationId,
    };
    void trackDubbingFunnelEvent(classifyDubbingOutcome(errorResult));
    return errorResult;
  } finally {
    registryFinish(operationId);
  }
}

async function buildDubSegmentsFromSpeech({
  sourceSegments,
  videoPath,
  ffmpeg,
  signal,
  operationId,
}: {
  sourceSegments: DubSegmentPayload[];
  videoPath: string;
  ffmpeg: FFmpegContext;
  signal: AbortSignal;
  operationId: string;
}): Promise<DubSegmentPayload[]> {
  if (!sourceSegments.length) {
    return [];
  }

  const MAX_UTTERANCE_DURATION = 20;

  let speechWindows: Array<{ start: number; end: number }> = [];
  try {
    const raw = await detectSpeechIntervals({
      inputPath: videoPath,
      operationId,
      signal,
      ffmpegPath: ffmpeg.ffmpegPath,
    });
    if (signal.aborted) {
      throw new DOMException('Operation cancelled', 'AbortError');
    }
    const normalized = normalizeSpeechIntervals({ intervals: raw });
    const merged = mergeAdjacentIntervals(normalized, 0.25);
    speechWindows = merged.flatMap(iv =>
      iv.end - iv.start > MAX_UTTERANCE_DURATION
        ? chunkSpeechInterval({
            interval: iv,
            duration: MAX_UTTERANCE_DURATION,
          })
        : [iv]
    );
  } catch (err) {
    log.warn(
      `[${operationId}] Falling back to subtitle timings; VAD failed:`,
      err
    );
    speechWindows = [];
  }

  const sortedSpeech = speechWindows
    .filter(iv => iv.end - iv.start >= 0.12)
    .sort((a, b) => a.start - b.start);

  const sortedSubs = [...sourceSegments].sort(
    (a, b) => (a.start ?? 0) - (b.start ?? 0)
  );
  const tolerance = 0.15;
  const assignments = new Map<number, DubSegmentPayload[]>();
  sortedSpeech.forEach((_, idx) => assignments.set(idx, []));
  const leftovers: DubSegmentPayload[] = [];

  let intervalIdx = 0;
  for (const seg of sortedSubs) {
    const segStart = Number(seg.start ?? 0);
    const segEnd = Number(seg.end ?? segStart);
    const segMid = segStart + (segEnd - segStart) / 2;

    while (
      intervalIdx < sortedSpeech.length &&
      segMid > sortedSpeech[intervalIdx].end + tolerance
    ) {
      intervalIdx++;
    }

    let assigned = false;
    const candidates = [intervalIdx, intervalIdx - 1];
    for (const idx of candidates) {
      if (idx == null || idx < 0) continue;
      const interval = sortedSpeech[idx];
      if (!interval) continue;
      const overlaps =
        segEnd >= interval.start - tolerance &&
        segStart <= interval.end + tolerance;
      if (overlaps) {
        assignments.get(idx)?.push(seg);
        assigned = true;
        break;
      }
    }

    if (!assigned) {
      leftovers.push(seg);
    }
  }

  const normalizeText = (text?: string) =>
    text?.replace(/\s+/g, ' ').trim() ?? '';

  const aggregated: DubSegmentPayload[] = [];
  sortedSpeech.forEach((interval, idx) => {
    const bucket = assignments.get(idx) ?? [];
    if (!bucket.length) return;

    const textParts: string[] = [];
    const originalParts: string[] = [];
    bucket.forEach(seg => {
      const translated = normalizeText(seg.translation);
      if (translated) textParts.push(translated);
      const original = normalizeText(seg.original);
      if (original) originalParts.push(original);
    });

    let dialogueText = textParts.join(' ');
    if (!dialogueText) {
      dialogueText = originalParts.join(' ');
    }
    dialogueText = dialogueText.trim();
    if (!dialogueText) return;

    const bucketStarts = bucket
      .map(seg => (Number.isFinite(seg.start) ? Number(seg.start) : NaN))
      .filter(n => !Number.isNaN(n));
    const bucketEnds = bucket
      .map(seg => (Number.isFinite(seg.end) ? Number(seg.end) : NaN))
      .filter(n => !Number.isNaN(n));

    let mergedStart = interval.start;
    if (bucketStarts.length) {
      const earliest = Math.min(...bucketStarts);
      if (Number.isFinite(earliest)) {
        mergedStart = Math.max(interval.start, earliest);
      }
    }

    let mergedEnd = interval.end;
    if (bucketEnds.length) {
      const latest = Math.max(...bucketEnds);
      if (Number.isFinite(latest)) {
        mergedEnd = Math.max(interval.end, latest);
      }
    }
    if (!Number.isFinite(mergedStart) || mergedStart < 0)
      mergedStart = interval.start;
    if (!Number.isFinite(mergedEnd) || mergedEnd <= mergedStart) {
      mergedEnd = mergedStart + Math.max(0.01, interval.end - interval.start);
    }

    aggregated.push({
      start: mergedStart,
      end: mergedEnd,
      translation: dialogueText,
      original: originalParts.join(' '),
      targetDuration: Math.max(0.01, mergedEnd - mergedStart),
      index: aggregated.length + 1,
    });
  });

  leftovers.forEach(seg => {
    const text = normalizeText(seg.translation) || normalizeText(seg.original);
    if (!text) return;
    const start = Number(seg.start ?? 0);
    const end = Number(seg.end ?? start);
    aggregated.push({
      start,
      end,
      translation: text,
      original: normalizeText(seg.original),
      targetDuration: end > start ? end - start : undefined,
      index: aggregated.length + 1,
    });
  });

  const MIN_SEGMENT_DURATION = 0.6;
  const MAX_SEGMENT_DURATION = 20;
  const BASE_TEXT_DURATION = 0.55;
  const PER_WORD_DURATION = 0.17;
  const APPROX_CHARS_PER_WORD = 3;
  const SILENCE_BUFFER = 0.15;

  const computeDurationFloor = (text: string): number => {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (!normalized) {
      return MIN_SEGMENT_DURATION;
    }
    const words = normalized.split(' ').filter(Boolean).length;
    const charCount = normalized.replace(/\s+/g, '').length;
    const approxWords = Math.max(
      words,
      Math.ceil(charCount / APPROX_CHARS_PER_WORD)
    );
    const estimated =
      BASE_TEXT_DURATION + Math.max(0, approxWords - 1) * PER_WORD_DURATION;
    return Math.max(
      MIN_SEGMENT_DURATION,
      Math.min(MAX_SEGMENT_DURATION, estimated)
    );
  };

  const sortedAggregated = [...aggregated].sort((a, b) => a.start - b.start);
  const finalSegments: DubSegmentPayload[] = [];

  sortedAggregated.forEach((seg, idx) => {
    const translation = (seg.translation ?? '').replace(/\s+/g, ' ').trim();
    if (!translation) return;

    const original = (seg.original ?? '').replace(/\s+/g, ' ').trim();
    const baseStart = Number.isFinite(seg.start) ? Number(seg.start) : 0;
    const anchorStart = Math.max(0, baseStart);
    let start = anchorStart;
    const expectedDuration = seg.targetDuration ?? seg.end - seg.start;
    let duration = Math.max(MIN_SEGMENT_DURATION, expectedDuration || 0);
    const minDurationForText = computeDurationFloor(translation);
    const desiredDuration = Math.min(
      MAX_SEGMENT_DURATION,
      Math.max(duration, minDurationForText)
    );
    let end = start + duration;
    let extraNeeded = desiredDuration - duration;

    if (extraNeeded > 0) {
      const nextStart = sortedAggregated[idx + 1]?.start;
      let availableAfter = Number.POSITIVE_INFINITY;
      if (Number.isFinite(nextStart)) {
        availableAfter = Math.max(
          0,
          (nextStart as number) - SILENCE_BUFFER - end
        );
      }
      const extendAfter = Math.min(extraNeeded, availableAfter);
      if (extendAfter > 0) {
        duration += extendAfter;
        end = start + duration;
        extraNeeded -= extendAfter;
      }

      if (extraNeeded > 0 && !Number.isFinite(availableAfter)) {
        duration += extraNeeded;
        end = start + duration;
        extraNeeded = 0;
      }

      if (extraNeeded > 0) {
        const prevSegment = finalSegments[finalSegments.length - 1];
        const earliestStart = prevSegment
          ? Math.max(prevSegment.end + SILENCE_BUFFER, anchorStart)
          : anchorStart;
        const maxShiftEarlier = Math.max(0, start - earliestStart);
        const shiftEarlier = Math.min(extraNeeded, maxShiftEarlier);
        if (shiftEarlier > 0) {
          start -= shiftEarlier;
          duration += shiftEarlier;
          end = start + duration;
          extraNeeded -= shiftEarlier;
        }
      }

      if (extraNeeded > 0) {
        duration += extraNeeded;
        end = start + duration;
        extraNeeded = 0;
      }
    }

    finalSegments.push({
      start,
      end,
      translation,
      original,
      targetDuration: duration,
      index: idx + 1,
    });
  });

  log.info(
    `[${operationId}] Prepared ${finalSegments.length} dub segments from ${sortedSpeech.length} speech windows (source lines: ${sortedSubs.length}).`
  );

  return finalSegments;
}

export async function handleGenerateTranscriptSummary(
  event: IpcMainInvokeEvent,
  options: import('@shared-types/app').TranscriptSummaryRequest,
  operationId: string
): Promise<{
  success: boolean;
  summary?: string;
  highlights?: import('@shared-types/app').TranscriptHighlight[];
  sections?: import('@shared-types/app').TranscriptSummarySection[];
  highlightStatus?: import('@shared-types/app').TranscriptHighlightStatus;
  error?: string;
  cancelled?: boolean;
  operationId: string;
}> {
  void trackSummaryFunnelEvent('summary_started');

  const controller = new AbortController();
  registerAutoCancel(operationId, event.sender, () => controller.abort());

  addSubtitle(operationId, controller);

  try {
    if (consumeCancelMarker(operationId)) {
      log.info(
        `[${operationId}] Summary operation cancelled before handler startup`
      );
      controller.abort();
      const cancelResult = { success: false, cancelled: true, operationId };
      void trackSummaryFunnelEvent(classifySummaryOutcome(cancelResult));
      return cancelResult;
    }

    const { summary, sections, highlights, highlightStatus } =
      await generateTranscriptSummary({
        segments: options.segments,
        targetLanguage: options.targetLanguage,
        signal: controller.signal,
        operationId,
        includeHighlights: options.includeHighlights !== false,
        effortLevel: options.effortLevel,
        progressCallback: progress => {
          event.sender.send('transcript-summary-progress', {
            ...progress,
            operationId,
          });
        },
      });

    const successResult = {
      success: true,
      summary,
      sections,
      highlights,
      highlightStatus,
      operationId,
    };
    void trackSummaryFunnelEvent(classifySummaryOutcome(successResult));
    return successResult;
  } catch (error: any) {
    const aborted =
      controller.signal.aborted ||
      error?.name === 'AbortError' ||
      error?.message === 'Operation cancelled';

    const insufficientCredits =
      !aborted &&
      String(error?.message ?? '').includes(ERROR_CODES.INSUFFICIENT_CREDITS);

    event.sender.send('transcript-summary-progress', {
      percent: 100,
      stage: aborted ? 'cancelled' : 'error',
      error: insufficientCredits
        ? ERROR_CODES.INSUFFICIENT_CREDITS
        : error?.message,
      operationId,
    });

    if (insufficientCredits) {
      // Track credit-blocked before throwing so it's not double-counted by caller
      const creditResult = {
        success: false,
        cancelled: false,
        error: ERROR_CODES.INSUFFICIENT_CREDITS,
        operationId,
      };
      void trackSummaryFunnelEvent(classifySummaryOutcome(creditResult));
      throw new Error(ERROR_CODES.INSUFFICIENT_CREDITS);
    }

    if (aborted) {
      const cancelResult = { success: false, cancelled: true, operationId };
      void trackSummaryFunnelEvent(classifySummaryOutcome(cancelResult));
      return cancelResult;
    }

    const errorResult = {
      success: false,
      cancelled: false,
      error: error?.message,
      operationId,
    };
    void trackSummaryFunnelEvent(classifySummaryOutcome(errorResult));
    throw error;
  } finally {
    registryFinish(operationId);
  }
}

export async function handleCutHighlightClip(
  event: IpcMainInvokeEvent,
  options: import('@shared-types/app').CutHighlightClipRequest,
  operationId: string
): Promise<import('@shared-types/app').CutHighlightClipResult> {
  const controller = new AbortController();
  registerAutoCancel(operationId, event.sender, () => controller.abort());
  addSubtitle(operationId, controller);

  let resolvedHighlightId: string | undefined = options.highlight?.id;
  const emitHighlightProgress = (
    percent: number,
    stage: string,
    extra?: Partial<HighlightCutProgress>
  ) => {
    const safePercent = Math.max(0, Math.min(100, percent));
    const payload: HighlightCutProgress = {
      percent: safePercent,
      stage,
      operationId,
      highlightId: extra?.highlightId ?? resolvedHighlightId,
      ...extra,
    };
    event.sender.send('highlight-cut-progress', payload);
  };

  try {
    const { ffmpeg } = checkServicesInitialized();
    const videoPath = options.videoPath;
    const highlight = options.highlight;

    if (!videoPath) {
      throw new Error('video-path-missing');
    }
    if (!highlight) {
      throw new Error('highlight-missing');
    }

    await assertSourceVideoAccessible(videoPath, operationId);

    let totalDur = 0;
    let durationKnown = false;
    try {
      totalDur = await ffmpeg.getMediaDuration(videoPath, controller.signal);
      durationKnown = Number.isFinite(totalDur) && totalDur > 0;
    } catch (err) {
      log.warn(
        `[${operationId}] Highlight clip duration probe failed for ${videoPath}`,
        err
      );
    }

    let videoMeta: VideoMeta | null = null;
    try {
      videoMeta = await ffmpeg.getVideoMetadata(videoPath);
      if (
        !durationKnown &&
        Number.isFinite(videoMeta?.duration) &&
        (videoMeta?.duration ?? 0) > 0
      ) {
        totalDur = videoMeta!.duration;
        durationKnown = true;
      }
    } catch (err) {
      log.warn(`[${operationId}] Video metadata probe failed`, err);
    }

    const aspectMode = resolveHighlightAspectMode(options.aspectMode);
    const enforceVertical = shouldApplyVerticalHighlightTransform(
      aspectMode,
      videoMeta
    );

    const sanitizedHighlight: TranscriptHighlight = {
      id: highlight.id,
      start: highlight.start,
      end: highlight.end,
      title: highlight.title,
      description: highlight.description,
      score: highlight.score,
      confidence: highlight.confidence,
      category: highlight.category,
      justification: highlight.justification,
      editorial: highlight.editorial
        ? validateHighlightEditorialPlan(
            highlight.editorial,
            highlight.end - highlight.start
          )
        : undefined,
    };
    resolvedHighlightId = sanitizedHighlight.id;

    const progressThrottleMs = 250;
    let lastProgressPercent = 5;
    let lastProgressAt = Date.now();

    emitHighlightProgress(lastProgressPercent, 'Preparing highlight clip');

    const [{ start: safeStart, end: safeEnd }] = resolveClipRanges(
      [sanitizedHighlight],
      totalDur
    );
    const duration = safeEnd - safeStart;

    const outPath = path.join(
      ffmpeg.tempDir,
      `highlight-${renderOperationPathToken(operationId)}-${Math.round(safeStart)}-${Math.round(safeEnd)}.mp4`
    );

    const handleFfmpegProgress = (pct: number) => {
      if (!Number.isFinite(pct)) return;
      const clamped =
        pct >= 100 ? 99 : Math.max(0, Math.min(100, Math.round(pct)));
      const now = Date.now();
      if (clamped < lastProgressPercent) {
        return;
      }
      if (
        clamped === lastProgressPercent &&
        now - lastProgressAt < progressThrottleMs
      ) {
        return;
      }
      lastProgressPercent = clamped;
      lastProgressAt = now;
      emitHighlightProgress(clamped, 'Cutting highlight clip');
    };

    const args = [
      '-y',
      '-ss',
      String(safeStart),
      '-i',
      videoPath,
      '-t',
      String(duration),
    ];

    const filterParts: string[] = [];
    let currentLabel = '0:v:0';
    let filterLabelCounter = 0;
    const nextLabel = (prefix: string) => `${prefix}${++filterLabelCounter}`;

    if (sanitizedHighlight.editorial) {
      if (aspectMode !== 'vertical_reframe')
        throw new Error('An editorial Short uses the Shorts Reframe format.');
      filterParts.push(
        buildEditorialReframeGraph(
          sanitizedHighlight.editorial,
          videoMeta?.width ?? 0,
          videoMeta?.height ?? 0,
          currentLabel,
          'editorialVideo',
          'editorial'
        )
      );
      currentLabel = 'editorialVideo';
    } else if (enforceVertical) {
      let verticalFilter = buildLegacyVerticalPadFilter();
      if (aspectMode === 'vertical_reframe') {
        emitHighlightProgress(12, 'Analyzing subject framing');
        const verticalPlan = await createVerticalReframePlanOrNull({
          operationId,
          contextLabel: 'Highlight clip',
          videoPath,
          clipStartSeconds: safeStart,
          clipEndSeconds: safeEnd,
          videoMeta: videoMeta ?? {
            duration,
            width: 0,
            height: 0,
            frameRate: 0,
          },
          ffmpeg,
          signal: controller.signal,
          onSampleProgress: (completed, total) => {
            const percent =
              12 + Math.round((completed / Math.max(1, total)) * 8);
            emitHighlightProgress(percent, 'Analyzing subject framing');
          },
        });
        verticalFilter = verticalPlan
          ? buildVerticalReframeFilter(verticalPlan)
          : buildLegacyVerticalPadFilter();
        if (verticalPlan) {
          log.info(
            `[${operationId}] Smart vertical reframe: ${verticalPlan.detectedSamples}/${verticalPlan.sampleCount} detections (${verticalPlan.strategy})`
          );
        } else {
          log.warn(
            `[${operationId}] Smart vertical reframe unavailable, falling back to padded portrait filter`
          );
        }
      } else {
        emitHighlightProgress(
          20,
          'Fitting original frame into vertical canvas'
        );
      }

      const reframedLabel = nextLabel('reframe');
      filterParts.push(`[${currentLabel}]${verticalFilter}[${reframedLabel}]`);
      currentLabel = reframedLabel;
    }

    const cleanup: string[] = [];
    try {
      await fs.mkdir(ffmpeg.tempDir, { recursive: true });
    } catch {
      // ignore mkdir errors; writeFile will throw if still unavailable
    }

    lastProgressPercent = Math.max(lastProgressPercent, 20);
    emitHighlightProgress(lastProgressPercent, 'Cutting highlight clip');

    const requiresVideoFilter = filterParts.length > 0;
    if (requiresVideoFilter) {
      args.push(
        '-filter_complex',
        filterParts.join(';'),
        '-map',
        `[${currentLabel}]`
      );
    } else {
      args.push('-map', '0:v:0?');
    }

    args.push('-map', '0:a:0?');

    // Accurate frame boundaries matter even when no crop/filter is applied.
    // Fading the first and last spoken words weakens the hook and the payoff.
    args.push(...HIGHLIGHT_VIDEO_ENCODER_ARGS, '-c:a', 'aac', '-b:a', '128k');

    args.push('-movflags', '+faststart', outPath);

    try {
      await runHighlightEncode(ffmpeg, args, {
        operationId,
        signal: controller.signal,
        totalDuration: duration,
        progress: handleFfmpegProgress,
      });
    } finally {
      await Promise.all(
        cleanup.map(temp => fs.unlink(temp).catch(() => void 0))
      );
    }

    const cutHighlight: TranscriptHighlight = {
      ...sanitizedHighlight,
      videoPath: outPath,
    };

    emitHighlightProgress(100, 'ready', { highlight: cutHighlight });

    return {
      success: true,
      highlight: cutHighlight,
      sourceRanges: [{ start: safeStart, end: safeEnd }],
      operationId,
    };
  } catch (error: any) {
    const aborted =
      controller.signal.aborted ||
      error?.name === 'AbortError' ||
      error?.message === 'Operation cancelled';

    const message = error?.message || 'Failed to cut highlight clip';

    emitHighlightProgress(100, aborted ? 'cancelled' : 'error', {
      error: message,
    });

    if (aborted) {
      return { success: false, cancelled: true, operationId };
    }
    throw error;
  } finally {
    registryFinish(operationId);
  }
}

/**
 * Check if a video file has at least one audio stream.
 */
async function hasAudioStream(
  videoPath: string,
  ffprobePath: string
): Promise<boolean> {
  return new Promise<boolean>(resolve => {
    const p = spawn(ffprobePath, [
      '-v',
      'error',
      '-select_streams',
      'a',
      '-show_entries',
      'stream=index',
      '-of',
      'csv=p=0',
      videoPath,
    ]);
    let out = '';
    p.stdout.on('data', d => (out += d));
    p.on('error', () => resolve(false));
    p.on('close', () => resolve(out.trim().length > 0));
  });
}

export async function handleCutCombinedHighlights(
  event: IpcMainInvokeEvent,
  options: CutCombinedHighlightsRequest,
  operationId: string
): Promise<CutCombinedHighlightsResult> {
  void trackMergeFunnelEvent('merge_started');

  const controller = new AbortController();
  registerAutoCancel(operationId, event.sender, () => controller.abort());
  addSubtitle(operationId, controller);

  const emitProgress = (
    percent: number,
    stage: string,
    extra?: Partial<CombinedHighlightCutProgress>
  ) => {
    const safePercent = Math.max(0, Math.min(100, percent));
    const payload: CombinedHighlightCutProgress = {
      percent: safePercent,
      stage,
      operationId,
      ...extra,
    };
    event.sender.send('combined-highlight-cut-progress', payload);
  };

  try {
    const { ffmpeg } = checkServicesInitialized();
    const videoPath = options.videoPath;
    const highlights = options.highlights;

    if (!videoPath) {
      throw new Error('video-path-missing');
    }
    if (!highlights || highlights.length < 2) {
      throw new Error('at-least-two-highlights-required');
    }

    await assertSourceVideoAccessible(videoPath, operationId);

    emitProgress(5, 'Preparing combined clip');

    // Get video duration
    let totalDur = 0;
    let durationKnown = false;
    try {
      totalDur = await ffmpeg.getMediaDuration(videoPath, controller.signal);
      durationKnown = Number.isFinite(totalDur) && totalDur > 0;
    } catch (err) {
      log.warn(
        `[${operationId}] Combined clip duration probe failed for ${videoPath}`,
        err
      );
    }

    // Get video metadata for aspect ratio
    let videoMeta: VideoMeta | null = null;
    try {
      videoMeta = await ffmpeg.getVideoMetadata(videoPath);
      if (
        !durationKnown &&
        Number.isFinite(videoMeta?.duration) &&
        (videoMeta?.duration ?? 0) > 0
      ) {
        totalDur = videoMeta!.duration;
        durationKnown = true;
      }
    } catch (err) {
      log.warn(`[${operationId}] Video metadata probe failed`, err);
    }

    const aspectMode = resolveHighlightAspectMode(options.aspectMode);
    const enforceVertical = shouldApplyVerticalHighlightTransform(
      aspectMode,
      videoMeta
    );

    if (highlights.some(h => h.editorial))
      throw new Error(
        'Render editorial Shorts individually. Combine source selections before authoring a single edit.'
      );

    // Check if video has audio stream
    const hasAudio = await hasAudioStream(videoPath, ffmpeg.ffprobePath);

    // Convert highlights to segments in user-defined order
    const segments = resolveClipRanges(highlights, totalDur);
    if (segments.length === 0) {
      throw new Error('no-valid-segments');
    }

    log.info(
      `[${operationId}] Combined highlights: ${highlights.length} highlights → ${segments.length} segments`
    );

    const verticalSegmentFilters: string[] = [];
    if (enforceVertical) {
      if (aspectMode === 'vertical_reframe') {
        emitProgress(10, 'Analyzing subject framing');
        for (let i = 0; i < segments.length; i += 1) {
          const seg = segments[i];
          const safeStart = Math.max(0, seg.start);
          const safeEnd = durationKnown ? Math.min(totalDur, seg.end) : seg.end;
          const segmentProgressBase = i / Math.max(1, segments.length);

          const verticalPlan = await createVerticalReframePlanOrNull({
            operationId,
            contextLabel: `Segment ${i + 1}/${segments.length}`,
            videoPath,
            clipStartSeconds: safeStart,
            clipEndSeconds: safeEnd,
            videoMeta: videoMeta ?? {
              duration: totalDur,
              width: 0,
              height: 0,
              frameRate: 0,
            },
            ffmpeg,
            signal: controller.signal,
            onSampleProgress: (completed, total) => {
              const segmentProgress =
                segmentProgressBase +
                completed / Math.max(1, total) / Math.max(1, segments.length);
              emitProgress(
                10 + Math.round(segmentProgress * 20),
                'Analyzing subject framing'
              );
            },
          });

          const verticalFilter = verticalPlan
            ? buildVerticalReframeFilter(verticalPlan)
            : buildLegacyVerticalPadFilter();
          verticalSegmentFilters.push(verticalFilter);

          if (verticalPlan) {
            log.info(
              `[${operationId}] Segment ${i + 1}/${segments.length} smart vertical reframe: ${verticalPlan.detectedSamples}/${verticalPlan.sampleCount} detections (${verticalPlan.strategy})`
            );
          } else {
            log.warn(
              `[${operationId}] Segment ${i + 1}/${segments.length} smart vertical reframe unavailable, falling back to padded portrait filter`
            );
          }
        }
      } else {
        emitProgress(20, 'Fitting original frame into vertical canvas');
        for (let i = 0; i < segments.length; i += 1) {
          verticalSegmentFilters.push(buildLegacyVerticalPadFilter());
        }
      }
    }

    emitProgress(30, 'Building combined clip');

    // Calculate total combined duration for progress
    let totalCombinedDuration = 0;
    for (const seg of segments) {
      totalCombinedDuration += seg.end - seg.start;
    }

    // Seek once to the earliest selected interval instead of decoding the
    // entire lead-in of a long archived video. Trim timestamps are now local.
    const seekOffset = Math.min(...segments.map(segment => segment.start));
    const sourceWindowDuration =
      Math.max(...segments.map(segment => segment.end)) - seekOffset;

    // Build FFmpeg filter chain with trim+concat
    const videoFilters: string[] = [];
    const audioFilters: string[] = [];
    const concatVideoInputs: string[] = [];
    const concatAudioInputs: string[] = [];

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const safeStart = seg.start - seekOffset;
      const safeEnd = seg.end - seekOffset;

      // Video trim + portrait reframe
      let vFilter = `[0:v]trim=start=${safeStart.toFixed(3)}:end=${safeEnd.toFixed(3)},setpts=PTS-STARTPTS`;
      if (enforceVertical) {
        vFilter += `,${verticalSegmentFilters[i] ?? buildLegacyVerticalPadFilter()}`;
      }
      vFilter += `[v${i}]`;
      videoFilters.push(vFilter);
      concatVideoInputs.push(`[v${i}]`);

      // Audio trim (only if video has audio)
      if (hasAudio) {
        audioFilters.push(
          `[0:a]atrim=start=${safeStart.toFixed(3)}:end=${safeEnd.toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`
        );
        concatAudioInputs.push(`[a${i}]`);
      }
    }

    // Concat all segments (with or without audio)
    // FFmpeg concat filter requires interleaved inputs: [v0][a0][v1][a1]... not [v0][v1]...[a0][a1]...
    const concatFilter = hasAudio
      ? `${concatVideoInputs.map((v, i) => v + concatAudioInputs[i]).join('')}concat=n=${segments.length}:v=1:a=1[outv][outa]`
      : `${concatVideoInputs.join('')}concat=n=${segments.length}:v=1:a=0[outv]`;

    const filterComplex = hasAudio
      ? [...videoFilters, ...audioFilters, concatFilter].join(';')
      : [...videoFilters, concatFilter].join(';');

    const outPath = path.join(
      ffmpeg.tempDir,
      `combined-${renderOperationPathToken(operationId)}.mp4`
    );

    const args = [
      '-y',
      '-ss',
      String(seekOffset),
      '-t',
      String(sourceWindowDuration),
      '-i',
      videoPath,
      '-filter_complex',
      filterComplex,
      '-map',
      '[outv]',
      ...(hasAudio ? ['-map', '[outa]'] : []),
      ...HIGHLIGHT_VIDEO_ENCODER_ARGS,
      ...(hasAudio ? ['-c:a', 'aac', '-b:a', '128k'] : []),
      '-movflags',
      '+faststart',
      outPath,
    ];

    const progressThrottleMs = 250;
    let lastProgressPercent = 30;
    let lastProgressAt = Date.now();

    const handleFfmpegProgress = (pct: number) => {
      if (!Number.isFinite(pct)) return;
      // Map FFmpeg progress (0-100) to our range (30-99)
      const mapped = 30 + pct * 0.69;
      const clamped = Math.max(30, Math.min(99, Math.round(mapped)));
      const now = Date.now();
      if (clamped <= lastProgressPercent) return;
      if (now - lastProgressAt < progressThrottleMs) return;
      lastProgressPercent = clamped;
      lastProgressAt = now;
      emitProgress(clamped, 'Cutting combined highlights');
    };

    emitProgress(30, 'Cutting combined highlights');

    await runHighlightEncode(ffmpeg, args, {
      operationId,
      signal: controller.signal,
      totalDuration: totalCombinedDuration,
      progress: handleFfmpegProgress,
    });

    emitProgress(100, 'ready');

    const successResult = {
      success: true,
      videoPath: outPath,
      sourceRanges: segments,
      operationId,
    };
    void trackMergeFunnelEvent(classifyMergeOutcome(successResult));
    return successResult;
  } catch (error: any) {
    const aborted =
      controller.signal.aborted ||
      error?.name === 'AbortError' ||
      error?.message === 'Operation cancelled';

    const message = error?.message || 'Failed to cut combined highlights';

    emitProgress(100, aborted ? 'cancelled' : 'error', {
      error: message,
    });

    const errorResult = {
      success: false,
      cancelled: aborted,
      operationId,
    };
    void trackMergeFunnelEvent(classifyMergeOutcome(errorResult));

    if (aborted) {
      return errorResult;
    }
    throw error;
  } finally {
    registryFinish(operationId);
  }
}

export async function previewDubVoice({
  voice,
  text,
}: {
  voice: string;
  text?: string;
}): Promise<{
  success: boolean;
  audioBase64?: string;
  format?: string;
  error?: string;
}> {
  const phrase = (text ?? 'Hello').trim() || 'Hello';
  try {
    const result = await synthesizeDubAi({
      segments: [
        {
          index: 1,
          start: 0,
          end: 1.5,
          translation: phrase,
          original: phrase,
        },
      ],
      voice,
      quality: 'standard',
      idempotencyKey: `preview-dub:${randomUUID()}`,
    });

    const audioBase64 =
      result.segments?.[0]?.audioBase64 ?? result.audioBase64 ?? null;
    if (!audioBase64) {
      return {
        success: false,
        error: 'Preview synthesis returned no audio',
      };
    }

    return {
      success: true,
      audioBase64,
      format: result.format ?? 'mp3',
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || String(err),
    };
  }
}

export async function handleTranslateOneLine(
  event: IpcMainInvokeEvent,
  options: {
    segment: import('@shared-types/app').SrtSegment;
    contextBefore?: import('@shared-types/app').SrtSegment[];
    contextAfter?: import('@shared-types/app').SrtSegment[];
    targetLanguage: string;
  },
  operationId: string
): Promise<{
  success: boolean;
  translation?: string;
  translationReview?: SrtSegment['translationReview'];
  review?: TranslationReviewOutcome;
  cancelled?: boolean;
  error?: string;
  operationId: string;
}> {
  const controller = new AbortController();
  registerAutoCancel(operationId, event.sender, () => controller.abort());
  addSubtitle(operationId, controller);
  let preserved: SrtSegment | undefined;

  try {
    const seg = options.segment;
    const startIndex = Math.max(
      0,
      (Number.isSafeInteger(seg.index) ? seg.index : 1) - 1
    );
    const ctxBefore = options.contextBefore ?? [];
    const ctxAfter = options.contextAfter ?? [];

    // Initial progress
    event.sender.send('generate-subtitles-progress', {
      percent: 0,
      stage: '__i18n__:starting',
      operationId,
    });

    // 1) Rough translation
    const rough = await translateBatch({
      batch: {
        segments: [seg],
        startIndex,
        endIndex: startIndex + 1,
        contextBefore: [],
        contextAfter: [],
        targetLang: options.targetLanguage,
      },
      targetLang: options.targetLanguage,
      operationId,
      signal: controller.signal,
    });
    preserved = rough[0]
      ? withTranslationReview(rough[0], options.targetLanguage, 'pending')
      : undefined;

    event.sender.send('generate-subtitles-progress', {
      percent: 40,
      stage: 'Translating 1/1',
      operationId,
      partialResult: '',
    });

    // Indicate review is about to begin for clearer UX
    event.sender.send('generate-subtitles-progress', {
      percent: 60,
      stage: '__i18n__:reviewing_range:1:1:1',
      operationId,
      phaseKey: 'review',
      model: getExactAiModelDisplayName(getReviewModel().model),
    });

    // 2) Review with context to improve quality
    const reviewBatch: ReviewBatch = {
      segments: preserved ? [preserved] : rough,
      startIndex,
      endIndex: startIndex + rough.length,
      targetLang: options.targetLanguage,
      contextBefore: ctxBefore,
      contextAfter: ctxAfter,
    };
    let reason: TranslationReviewOutcome['reason'];
    try {
      const reviewed = await reviewTranslationBatch({
        batch: reviewBatch,
        operationId,
        signal: controller.signal,
      });
      preserved = reviewed[0] ?? preserved;
    } catch (error) {
      if (controller.signal.aborted || (error as any)?.name === 'AbortError')
        throw error;
      reason = isInsufficientCreditsError(error)
        ? 'insufficient_credits'
        : 'provider_error';
    }
    if (controller.signal.aborted)
      throw new DOMException('Operation cancelled', 'AbortError');
    const translation = preserved?.translation?.trim();
    if (!translation)
      throw new Error('Subtitle cue translation returned no text.');
    const complete =
      translationReviewStatus(preserved!, options.targetLanguage) ===
      'complete';
    const review: TranslationReviewOutcome = {
      status: complete ? 'complete' : 'incomplete',
      total: 1,
      completed: complete ? 1 : 0,
      ...(!complete ? { reason: reason ?? 'provider_error' } : {}),
    };

    event.sender.send('generate-subtitles-progress', {
      percent: 100,
      stage: complete
        ? '__i18n__:completed'
        : '__i18n__:translationReview.incomplete',
      operationId,
    });

    return {
      success: true,
      translation,
      translationReview: preserved?.translationReview,
      review,
      operationId,
    };
  } catch (error: any) {
    if (!preserved && Array.isArray(error?.partialSegments)) {
      const partial = error.partialSegments.find(
        (s: SrtSegment) =>
          s?.id === options.segment.id &&
          s.original === options.segment.original &&
          s.translation?.trim()
      );
      if (partial)
        preserved = withTranslationReview(
          partial,
          options.targetLanguage,
          'pending'
        );
    }
    const failure = describeTaskFailure(error);
    try {
      event.sender.send('generate-subtitles-progress', {
        percent: 100,
        stage: failure.stage,
        error: failure.error,
        cancelled: failure.cancelled,
        operationId,
      });
    } catch (cbErr: any) {
      log.debug(
        `[${operationId}] Progress callback failed: ${cbErr?.message || cbErr}`
      );
    }
    return {
      success: false,
      cancelled: failure.cancelled,
      error: failure.error,
      operationId,
      ...(preserved?.translation
        ? {
            translation: preserved.translation,
            translationReview: preserved.translationReview,
          }
        : {}),
    };
  } finally {
    registryFinish(operationId);
  }
}

export async function handleTranscribeOneLine(
  event: IpcMainInvokeEvent,
  options: {
    videoPath: string;
    sourceUrl?: string | null;
    segment: { start: number; end: number };
    promptContext?: string;
  },
  operationId: string
): Promise<{
  success: boolean;
  transcript?: string;
  segments?: import('@shared-types/app').SrtSegment[];
  cancelled?: boolean;
  error?: string;
  operationId: string;
}> {
  const { ffmpeg } = checkServicesInitialized();

  const controller = new AbortController();
  registerAutoCancel(operationId, event.sender, () => controller.abort());
  addSubtitle(operationId, controller);

  let tempAudioPath: string | null = null;
  try {
    // promptContext was a Whisper prompt hint; Scribe does not take one.
    const { videoPath, sourceUrl, segment } = options;
    if (!videoPath || !segment || segment.end <= segment.start) {
      throw new Error('Invalid transcribe-one-line options');
    }
    await assertSourceVideoAccessible(videoPath, operationId);
    const sourceIdentity = await resolveDurableTranscriptionSourceIdentity({
      videoPath,
      sourceUrl,
    });
    const baseStart = Math.max(0, segment.start);
    const baseDur = Math.max(0.05, segment.end - segment.start);
    const pad = 0.2;
    const start = Math.max(0, baseStart - pad);
    const duration = baseDur + pad * 2;

    const baseName = mkTempAudioName(`${operationId}_slice_fill`);
    tempAudioPath = path.isAbsolute(baseName)
      ? baseName
      : path.join(ffmpeg.tempDir, baseName);

    event.sender.send('generate-subtitles-progress', {
      percent: 10,
      stage: '__i18n__:extracting_audio',
      operationId,
    });
    await extractAudioSegment(ffmpeg, {
      input: videoPath,
      output: tempAudioPath,
      start,
      duration,
      operationId,
      signal: controller.signal,
    });

    event.sender.send('generate-subtitles-progress', {
      percent: 30,
      stage: '__i18n__:transcribing_of:1:1',
      operationId,
    });

    const res = await transcribePass({
      audioPath: tempAudioPath,
      sourceMediaPath: videoPath,
      durableRecoverySeed: buildDurableTranscriptionRecoverySeed({
        sourceIdentity,
        start,
        end: start + duration,
        mode: 'slice-fill',
      }),
      services: { ffmpeg },
      progressCallback: p => {
        const mapped = Math.min(95, Math.max(35, p.percent));
        // Do NOT forward partialResult for one-line transcribe to avoid replacing the entire store
        event.sender.send('generate-subtitles-progress', {
          // Terminal failures keep their reason so the renderer can say why.
          percent: p.error || p.cancelled ? p.percent : mapped,
          stage: p.stage,
          error: p.error,
          cancelled: p.cancelled,
          current: p.current,
          total: p.total,
          operationId,
        });
      },
      operationId,
      signal: controller.signal,
    });
    const offset = start;
    const segsOut = res.segments.map(s => ({
      ...s,
      start: s.start + offset,
      end: s.end + offset,
    })) as any;
    const transcriptText = (segsOut || [])
      .map((s: any) => String((s as any).original ?? ''))
      .join(' ')
      .replace(/\s{2,}/g, ' ')
      .trim();

    event.sender.send('generate-subtitles-progress', {
      percent: 100,
      stage: '__i18n__:completed',
      operationId,
    });

    return {
      success: true,
      transcript: transcriptText,
      segments: segsOut,
      operationId,
    };
  } catch (error: any) {
    const failure = describeTaskFailure(error);
    try {
      event.sender.send('generate-subtitles-progress', {
        percent: 100,
        stage: failure.stage,
        error: failure.error,
        cancelled: failure.cancelled,
        operationId,
      });
    } catch (cbErr: any) {
      log.debug(
        `[${operationId}] Progress callback failed: ${cbErr?.message || cbErr}`
      );
    }
    return {
      success: false,
      cancelled: failure.cancelled,
      error: failure.error,
      operationId,
    };
  } finally {
    if (tempAudioPath) {
      await safeDeleteTempFile(tempAudioPath);
    }
    registryFinish(operationId);
  }
}

export async function handleTranscribeRemaining(
  event: IpcMainInvokeEvent,
  options: {
    videoPath: string;
    sourceUrl?: string | null;
    start: number;
    end?: number;
    jobContext?: JobContext;
  },
  operationId: string
): Promise<{
  transcriptionCoverage?: import('@shared-types/app').TranscriptionCoverage;
  success: boolean;
  segments?: import('@shared-types/app').SrtSegment[];
  cancelled?: boolean;
  error?: string;
  operationId: string;
}> {
  const { ffmpeg } = checkServicesInitialized();

  const controller = new AbortController();
  registerAutoCancel(operationId, event.sender, () => controller.abort());
  addSubtitle(operationId, controller);

  let tempAudioPath: string | null = null;
  try {
    const { videoPath, sourceUrl, start, end } = options;
    if (!videoPath || typeof start !== 'number') {
      throw new Error('Invalid transcribe-remaining options');
    }
    await assertSourceVideoAccessible(videoPath, operationId);
    const sourceIdentity = await resolveDurableTranscriptionSourceIdentity({
      videoPath,
      sourceUrl,
    });
    const durationFull = await ffmpeg.getMediaDuration(
      videoPath,
      controller.signal
    );
    const sliceStart = Math.max(0, start);
    const sliceEnd =
      typeof end === 'number' ? Math.min(end, durationFull) : durationFull;
    const sliceDur = Math.max(0, sliceEnd - sliceStart);
    if (sliceDur <= 0.05) {
      return {
        success: true,
        segments: [],
        operationId,
        transcriptionCoverage: { endSec: sliceEnd, durationSec: durationFull },
      };
    }

    const baseName = mkTempAudioName(`${operationId}_tail`);
    tempAudioPath = path.isAbsolute(baseName)
      ? baseName
      : path.join(ffmpeg.tempDir, baseName);

    event.sender.send('generate-subtitles-progress', {
      percent: 10,
      stage: 'Extracting audio segment...',
      operationId,
    });
    await extractAudioSegment(ffmpeg, {
      input: videoPath,
      output: tempAudioPath,
      start: sliceStart,
      duration: sliceDur,
      operationId,
      signal: controller.signal,
    });

    event.sender.send('generate-subtitles-progress', {
      percent: 30,
      stage: 'Transcribing 1/1',
      operationId,
    });

    const tailAudioPath = tempAudioPath;
    const res = await runWithJobDetails(
      {
        ...options.jobContext,
        sourceSite:
          options.jobContext?.sourceSite ?? siteNameFromUrl(sourceUrl),
        videoSeconds: durationFull,
      },
      () =>
        transcribePass({
          audioPath: tailAudioPath,
          sourceMediaPath: videoPath,
          durableRecoverySeed: buildDurableTranscriptionRecoverySeed({
            sourceIdentity,
            start: sliceStart,
            end: sliceEnd,
            mode: 'remaining',
          }),
          services: { ffmpeg },
          progressCallback: p => {
            const mapped = Math.min(95, Math.max(35, p.percent));
            // Forward partialResult with an absolute time offset so renderer can append tail incrementally
            event.sender.send('generate-subtitles-progress', {
              // Terminal failures keep their reason so the renderer can say why.
              percent: p.error || p.cancelled ? p.percent : mapped,
              stage: p.stage,
              error: p.error,
              cancelled: p.cancelled,
              current: p.current,
              total: p.total,
              partialResult: (p as any).partialResult,
              operationId,
              startOffset: sliceStart,
              tailMode: true,
            });
          },
          operationId,
          signal: controller.signal,
        })
    );

    const segsOut = res.segments.map(s => ({
      ...s,
      start: s.start + sliceStart,
      end: s.end + sliceStart,
    })) as any;

    event.sender.send('generate-subtitles-progress', {
      percent: 100,
      stage: '__i18n__:completed',
      operationId,
    });
    return {
      success: true,
      segments: segsOut,
      operationId,
      transcriptionCoverage: { endSec: sliceEnd, durationSec: durationFull },
    };
  } catch (error: any) {
    const failure = describeTaskFailure(error, {
      aborted: controller.signal.aborted,
    });
    try {
      event.sender.send('generate-subtitles-progress', {
        percent: 100,
        stage: failure.stage,
        error: failure.error,
        cancelled: failure.cancelled,
        operationId,
      });
    } catch (cbErr: any) {
      log.debug(
        `[${operationId}] Progress callback failed: ${cbErr?.message || cbErr}`
      );
    }
    return {
      success: false,
      cancelled: failure.cancelled,
      error: failure.error,
      operationId,
    };
  } finally {
    if (tempAudioPath) {
      await safeDeleteTempFile(tempAudioPath);
    }
    registryFinish(operationId);
  }
}

export async function handleGetVideoMetadata(_event: any, filePath: string) {
  if (!ffmpegCtx) {
    log.error('[getVideoMetadata] FFmpegContext not initialized.');
    return { success: false, error: 'FFmpegContext not available.' };
  }

  let statInfo: Stats | null = null;
  try {
    statInfo = await fs.stat(filePath);
  } catch (statError: any) {
    log.warn(
      `[getVideoMetadata] Failed to stat ${filePath}:`,
      statError?.message || statError
    );
  }

  if (isLikelyICloudPlaceholder(statInfo)) {
    log.warn(
      `[getVideoMetadata] ${filePath} appears to be an iCloud placeholder (size=${statInfo?.size}, blocks=${(statInfo as any)?.blocks ?? 'n/a'})`
    );
    return {
      success: false,
      error: 'File is still downloading from iCloud.',
      code: 'icloud-placeholder',
    };
  }

  try {
    const metadata = await ffmpegCtx.getVideoMetadata(filePath);
    return { success: true, metadata };
  } catch (error: any) {
    log.error(
      `[getVideoMetadata] Error getting metadata for ${filePath}:`,
      error
    );
    if (!statInfo) {
      try {
        statInfo = await fs.stat(filePath);
      } catch {
        // ignore second stat failure
      }
    }

    const details: string | undefined =
      typeof error?.details === 'string' ? error.details : undefined;
    const placeholderAfterError = isLikelyICloudPlaceholder(statInfo);
    const code = placeholderAfterError ? 'icloud-placeholder' : 'probe-error';
    let message: string;

    if (placeholderAfterError) {
      message = 'File is still downloading from iCloud.';
    } else if (code === 'probe-error') {
      message =
        'Unable to analyse video metadata. Please ensure the file is fully downloaded and accessible, then try again.';
    } else {
      message = error?.message || 'Failed to get video metadata.';
    }

    return {
      success: false,
      error: message,
      code,
      details,
    };
  }
}

function isLikelyICloudPlaceholder(stat: Stats | null): boolean {
  if (!stat) return false;
  if (process.platform !== 'darwin') return false;
  if (typeof (stat as any).blocks !== 'number') return false;
  if (stat.isDirectory()) return false;
  if (stat.size <= 0) return false;
  return (stat as any).blocks === 0;
}
