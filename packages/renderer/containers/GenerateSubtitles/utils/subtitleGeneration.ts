import { translationCompletionStage } from '../../../utils/translationReview';
import {
  beginTranslationDocumentScope,
  translationDocumentIsCurrent,
  flushTranslationCheckpoints,
  applyTranslationCheckpoint,
} from '../../../utils/translation-document-scope';
import { useTaskStore } from '../../../state';
import * as FileIPC from '../../../ipc/file';
import * as SubtitlesIPC from '../../../ipc/subtitles';
import { parseSrt } from '../../../../shared/helpers';
import type {
  ProductStartTrigger,
  SrtSegment,
  SubtitleSourceProvenance,
  TranslationReviewOutcome,
} from '@shared-types/app';
import { translationReviewNeedsDecision } from '../../../../shared/helpers/translation-review';
import { i18n } from '../../../i18n';
import { buildSrt } from '../../../../shared/helpers';
import {
  DEFAULT_DUB_VOICE,
  normalizeDubVoice,
} from '../../../../shared/constants/dub-voices';
import { useSubStore, useUIStore, useVideoStore } from '../../../state';
import { openUnsavedSrtConfirm } from '../../../state/modal-store';
import { saveCurrentSubtitles } from '../../../utils/saveSubtitles';
import { didSaveSubtitleFile } from '../../../utils/saveSubtitles';
import { useUrlStore } from '../../../state/url-store';
import * as SystemIPC from '../../../ipc/system';
import {
  getSourceVideoUnavailableMessage,
  isSourceVideoPathAccessible,
} from '../../../utils/sourceVideoErrors';
import { resolveTranslationFailure } from '../../../utils/translationFailure';
import { resolveTaskFailure } from '../../../utils/taskFailure';
import { logError } from '../../../utils/logger';
import {
  storeGeneratedSubtitleArtifact,
  unmountCurrentSubtitles,
} from '../../../utils/subtitle-library';
import { preserveWordTimingsOnTranslatedSegments } from '../../../utils/preserve-word-timings';
import { detachSourceLinkedSubtitleOwnership } from '../../../utils/source-linked-subtitle-ownership';
import { registerStage5CreditRefreshOperation } from '../../../utils/creditRefreshOperations';
import { isExplicitCancellation } from '../../../../shared/cancelled-error';
import { registerFullTranscriptionSeconds } from '../../../utils/creditShortfall';
import { isTextInLanguage } from '../../../utils/detectTextLanguage';

export interface GenerateSubtitlesParams {
  videoFile: File | null;
  videoFilePath: string | null;
  targetLanguage: string;
  operationId: string;
  workflowOwner?: 'default' | 'highlight';
  /** Free preview: transcribe only the first N seconds. */
  previewEndSec?: number;
}

export interface GenerateSubtitlesResult {
  success: boolean;
  /** Localized reason, including credit refusals handled by a dialog without a banner. */
  error?: string;
  cancelled?: boolean;
  subtitles?: string;
}

function buildGenerateSubtitlesDurableRecoverySeed({
  videoFile,
  sourceUrl,
}: {
  videoFile: File | null;
  sourceUrl: string | null;
}): string | null {
  const normalizedSourceUrl = String(sourceUrl || '').trim();
  if (normalizedSourceUrl) {
    return ['generate-subtitles-source-url-v1', normalizedSourceUrl].join('\n');
  }

  if (!videoFile) {
    return null;
  }

  return [
    'generate-subtitles-file-v1',
    String(videoFile.name || '').trim(),
    String(
      typeof videoFile.size === 'number' && Number.isFinite(videoFile.size)
        ? videoFile.size
        : ''
    ),
    String(
      typeof videoFile.lastModified === 'number' &&
        Number.isFinite(videoFile.lastModified)
        ? videoFile.lastModified
        : ''
    ),
    String(videoFile.type || '').trim(),
  ].join('\n');
}

function resolveTranslationSourceAssociation(): {
  sourceVideoPath: string | null;
  sourceUrl: string | null;
  sourceProvenance: SubtitleSourceProvenance | null;
  titleHint: string | null;
} {
  const subtitleState = useSubStore.getState();
  const videoState = useVideoStore.getState();
  const mountedVideoPath = videoState.originalPath ?? videoState.path ?? null;
  const subtitlesBelongToCurrentVideo =
    Boolean(subtitleState.sourceVideoPath) &&
    Boolean(mountedVideoPath) &&
    subtitleState.sourceVideoPath === mountedVideoPath;

  return {
    sourceVideoPath: subtitleState.sourceVideoPath ?? null,
    sourceUrl:
      subtitleState.sourceProvenance === 'youtube_automatic_captions'
        ? (subtitleState.sourceUrl ?? null)
        : subtitlesBelongToCurrentVideo
          ? videoState.sourceUrl
          : null,
    sourceProvenance: subtitleState.sourceProvenance ?? null,
    titleHint: videoState.file?.name ?? subtitleState.documentTitle ?? null,
  };
}

export async function executeSrtTranslation({
  segments,
  targetLanguage,
  operationId,
  analyticsTrigger,
}: {
  segments: any[];
  targetLanguage: string;
  operationId: string;
  /** Anonymous counts only: where this run was started from. */
  analyticsTrigger?: ProductStartTrigger;
}): Promise<{
  success: boolean;
  subtitles?: string;
  cancelled?: boolean;
  error?: string;
  /** The lines were already in the target language; nothing was sent. */
  skipped?: boolean;
  review?: TranslationReviewOutcome;
  /** The cues exactly as this run loaded them into the editor. */
  loadedSegments?: SrtSegment[];
}> {
  // Atomically check and start translation (prevents race condition)
  const started = useTaskStore
    .getState()
    .tryStartTranslation(
      operationId,
      i18n.t('generateSubtitles.status.starting')
    );
  if (!started) {
    return { success: false };
  }

  // Already in the target language (e.g. English into English): there is
  // nothing to translate, so don't spend anything. The original lines are the
  // subtitles in that language.
  if (
    isTextInLanguage(
      segments.map(seg => seg?.original),
      targetLanguage
    )
  ) {
    if (segments.some(seg => String(seg?.translation || '').trim())) {
      useUIStore.getState().setSubtitleDisplayMode('original');
    }
    useTaskStore.getState().setTranslation({
      stage: i18n.t(
        'progress.legacy.skippingSameLanguage',
        'Already in this language, no translation needed'
      ),
      percent: 100,
      inProgress: false,
      isCompleted: true,
    });
    return { success: true, skipped: true };
  }
  registerStage5CreditRefreshOperation(operationId);

  if (useUIStore.getState().subtitleDisplayMode === 'original') {
    useUIStore.getState().setSubtitleDisplayMode('translation');
  }

  // Clear stale errors so users only see current run failures.
  useUrlStore.getState().clearError();

  const srtContent = buildSrt({ segments, mode: 'dual' });
  const endScope = beginTranslationDocumentScope(operationId);

  try {
    const { qualityTranslation } = useUIStore.getState();
    const res = await SubtitlesIPC.translateSubtitles({
      segments,
      subtitles: srtContent,
      targetLanguage,
      operationId,
      qualityTranslation,
      ...(analyticsTrigger ? { analyticsTrigger } : {}),
    });
    await flushTranslationCheckpoints(operationId);
    if (!translationDocumentIsCurrent(operationId))
      return { success: false, cancelled: true };
    if (res?.success && res?.translatedSubtitles) {
      const translatedSegments =
        res.translatedSegments ?? parseSrt(res.translatedSubtitles);
      const finalSegments = preserveWordTimingsOnTranslatedSegments(
        segments,
        translatedSegments
      );
      const { sourceVideoPath, sourceUrl, sourceProvenance, titleHint } =
        resolveTranslationSourceAssociation();
      let documentMeta = null;
      try {
        const documentSaveResult = await FileIPC.saveSubtitleDocumentRecord({
          segments: finalSegments,
          transcriptionCoverage: useSubStore.getState().transcriptionCoverage,
          title: titleHint,
          sourceVideoPath: sourceVideoPath ?? null,
          sourceVideoAssetIdentity:
            useVideoStore.getState().sourceAssetIdentity ?? null,
          sourceUrl,
          sourceProvenance,
          subtitleKind: 'translation',
          targetLanguage,
        });
        if (documentSaveResult.success && documentSaveResult.document) {
          documentMeta = documentSaveResult.document;
        }
      } catch (documentError) {
        console.error(
          '[subtitleGeneration] Failed to create translation subtitle document:',
          documentError
        );
      }
      let libraryMeta = null;
      try {
        libraryMeta = await storeGeneratedSubtitleArtifact({
          content: res.translatedSubtitles,
          segments: finalSegments,
          kind: 'translation',
          targetLanguage,
          sourceVideoPath: sourceVideoPath ?? null,
          sourceUrl,
          titleHint,
        });
      } catch (storeErr) {
        console.error(
          '[subtitleGeneration] Failed to store translated subtitle history:',
          storeErr
        );
      }
      // Preserve source linkage and automatic-caption provenance, but
      // translated documents should not retain transcription-review engine
      // state from the source transcript.
      if (!translationDocumentIsCurrent(operationId))
        return { success: false, cancelled: true };
      useSubStore
        .getState()
        .load(
          finalSegments,
          null,
          'fresh',
          sourceVideoPath ?? null,
          null,
          libraryMeta,
          undefined,
          documentMeta
        );
      const loaded = useSubStore.getState();
      const loadedSegments = loaded.order.map(id => loaded.segments[id]);
      useUrlStore.getState().clearError();
      useTaskStore.getState().setTranslation({
        stage: translationCompletionStage(res),
        percent: 100,
        inProgress: false,
        isCompleted: res.review?.status !== 'incomplete',
      });
      return {
        success: true,
        subtitles: res.translatedSubtitles,
        review: res.review,
        loadedSegments,
      };
    }

    if (
      res?.partialSegments?.length &&
      !(await applyTranslationCheckpoint(operationId, res.partialSegments))
    )
      return { success: false, cancelled: true };

    const cancelled = Boolean(res?.cancelled);
    const failure = resolveTranslationFailure({
      error: res?.error,
      cancelled,
      operationId,
    });

    useTaskStore.getState().setTranslation({
      stage: failure.stage,
      percent: 100,
      inProgress: false,
      isCompleted: false,
    });

    if (!cancelled) {
      logError('translate_full', res?.error || failure.stage, {
        operationId,
        targetLanguage,
        segmentCount: Array.isArray(segments) ? segments.length : 0,
      });
    }

    if (failure.banner) {
      useUrlStore.getState().setOperationError(failure.banner);
    }

    return { success: false, cancelled, error: res?.error };
  } catch (err: any) {
    if (!translationDocumentIsCurrent(operationId))
      return { success: false, cancelled: true };
    logError('translate_full', err, {
      operationId,
      targetLanguage,
      segmentCount: Array.isArray(segments) ? segments.length : 0,
    });
    const errorMsg = err?.message || String(err);
    const cancelled = isExplicitCancellation(err);
    const failure = resolveTranslationFailure({
      error: err instanceof Error ? err : errorMsg,
      cancelled,
      operationId,
    });

    useTaskStore.getState().setTranslation({
      stage: failure.stage,
      percent: 100,
      inProgress: false,
      isCompleted: false,
    });

    if (failure.banner) {
      useUrlStore.getState().setOperationError(failure.banner);
    }

    return { success: false, cancelled, error: errorMsg };
  } finally {
    if (useTaskStore.getState().translation.id === operationId)
      useTaskStore.getState().setTranslation({ inProgress: false });
    await flushTranslationCheckpoints(operationId);
    endScope();
  }
}

export async function executeDubGeneration({
  segments,
  operationId,
  videoPath,
  voice,
  targetLanguage,
  videoDurationSeconds,
  sourceLanguage,
}: {
  segments: any[];
  operationId: string;
  videoPath?: string | null;
  voice?: string;
  targetLanguage?: string;
  videoDurationSeconds?: number;
  sourceLanguage?: string;
}): Promise<{
  success: boolean;
  videoPath?: string;
  audioPath?: string;
  cancelled?: boolean;
}> {
  if (!Array.isArray(segments) || segments.length === 0) {
    return { success: false };
  }

  if (segments.some(translationReviewNeedsDecision)) {
    useUrlStore
      .getState()
      .setOperationError(i18n.t('translationReview.incomplete'));
    return { success: false };
  }

  if (videoPath && !(await isSourceVideoPathAccessible(videoPath))) {
    const message = getSourceVideoUnavailableMessage();
    try {
      useUrlStore.getState().setOperationError(message);
    } catch {
      // ignore
    }
    return { success: false };
  }

  // Atomically check and start dubbing (prevents race condition)
  const started = useTaskStore
    .getState()
    .tryStartDubbing(operationId, i18n.t('generateSubtitles.status.starting'));
  if (!started) {
    return { success: false };
  }
  registerStage5CreditRefreshOperation(operationId);

  const payloadSegments = segments.map((seg: any, idx: number) => ({
    start: Number(seg?.start ?? 0),
    end: Number(seg?.end ?? 0),
    original: String(seg?.original ?? ''),
    translation: String(seg?.translation ?? ''),
    index: typeof seg?.index === 'number' ? seg.index : idx + 1,
    targetDuration:
      typeof seg?.start === 'number' &&
      typeof seg?.end === 'number' &&
      Number.isFinite(seg.start) &&
      Number.isFinite(seg.end) &&
      seg.end > seg.start
        ? Number(seg.end) - Number(seg.start)
        : undefined,
  }));

  const { dubVoice, dubAmbientMix } = useUIStore.getState();
  const quality = 'standard';
  // Legacy OpenAI voice names map to ElevenLabs voices (dubbing is
  // ElevenLabs-only).
  const selectedVoice =
    normalizeDubVoice(voice ?? dubVoice) || DEFAULT_DUB_VOICE;

  try {
    const res = await SubtitlesIPC.dubSubtitles({
      segments: payloadSegments,
      voice: selectedVoice,
      operationId,
      videoPath: videoPath ?? null,
      quality,
      ambientMix: dubAmbientMix,
      targetLanguage,
      videoDurationSeconds,
      sourceLanguage,
    });

    if (res?.success) {
      useTaskStore.getState().setDubbing({
        stage: i18n.t('generateSubtitles.status.completed'),
        percent: 100,
        inProgress: false,
        isCompleted: true,
      });

      useVideoStore.getState().registerDubbedResult({
        videoPath: res.videoPath ?? null,
        audioPath: res.audioPath ?? null,
      });

      if (res.videoPath) {
        try {
          await useVideoStore.getState().setActiveTrack('dubbed');
        } catch (err) {
          console.error(
            '[executeDubGeneration] Failed to activate dubbed track:',
            err
          );
        }
      }

      return {
        success: true,
        videoPath: res.videoPath,
        audioPath: res.audioPath,
        cancelled: res.cancelled,
      };
    }

    const failure = resolveTaskFailure({
      error: res?.error,
      cancelled: res?.cancelled,
      operationId,
      task: 'dubbing',
    });
    if (!failure.cancelled) {
      logError('dub', res?.error || failure.stage, {
        operationId,
        voice: selectedVoice,
        targetLanguage,
        segmentCount: payloadSegments.length,
        hasVideoPath: Boolean(videoPath),
      });
    }
    if (failure.banner) {
      try {
        useUrlStore.getState().setOperationError(failure.banner);
      } catch {
        // ignore store errors
      }
    }
    useTaskStore.getState().setDubbing({
      stage: failure.stage,
      percent: 100,
      inProgress: false,
      isCompleted: false,
    });
    return { success: false, cancelled: res?.cancelled };
  } catch (error) {
    logError('dub', error, {
      operationId,
      voice: selectedVoice,
      targetLanguage,
      segmentCount: payloadSegments.length,
      hasVideoPath: Boolean(videoPath),
    });
    const failure = resolveTaskFailure({
      error,
      cancelled: isExplicitCancellation(error),
      operationId,
      task: 'dubbing',
    });
    if (failure.banner) {
      try {
        useUrlStore.getState().setOperationError(failure.banner);
      } catch {
        // ignore
      }
    }
    useTaskStore.getState().setDubbing({
      stage: failure.stage,
      percent: 100,
      inProgress: false,
      isCompleted: false,
    });
    return { success: false, cancelled: failure.cancelled };
  }
}

/**
 * Save what is mounted as the source's translated document and library
 * artifact, the way a whole-video run does. Used when a free preview is
 * finished in place: the cues were appended and translated piecemeal.
 */
export async function persistMountedTranslation(
  targetLanguage: string
): Promise<void> {
  const store = useSubStore.getState();
  const segments = store.order.map(id => store.segments[id]).filter(Boolean);
  if (segments.length === 0) return;
  const { sourceVideoPath, sourceUrl, sourceProvenance, titleHint } =
    resolveTranslationSourceAssociation();
  const saved = await FileIPC.saveSubtitleDocumentRecord({
    ...(store.subtitleKind === 'translation' &&
    store.targetLanguage === targetLanguage
      ? { documentId: store.documentId }
      : {}),
    segments,
    transcriptionCoverage: store.transcriptionCoverage,
    title: titleHint,
    sourceVideoPath: sourceVideoPath ?? null,
    sourceVideoAssetIdentity:
      useVideoStore.getState().sourceAssetIdentity ?? null,
    sourceUrl,
    sourceProvenance,
    subtitleKind: 'translation',
    targetLanguage,
  });
  if (!saved.success || !saved.document) {
    throw new Error(saved.error || 'Failed to save finished translation');
  }
  if (
    useSubStore.getState().documentGeneration === store.documentGeneration &&
    useSubStore.getState().editRevision === store.editRevision &&
    useSubStore.getState().documentId === store.documentId
  ) {
    useSubStore.getState().setDocumentMeta(saved.document);
  }
  try {
    await storeGeneratedSubtitleArtifact({
      content: buildSrt({ segments, mode: 'dual' }),
      segments,
      kind: 'translation',
      targetLanguage,
      sourceVideoPath: sourceVideoPath ?? null,
      sourceUrl,
      titleHint,
    });
  } catch (error) {
    console.error(
      '[subtitleGeneration] Failed to store finished preview:',
      error
    );
  }
}

export async function executeSubtitleGeneration({
  videoFile,
  videoFilePath,
  targetLanguage,
  operationId,
  workflowOwner = 'default',
  previewEndSec,
}: GenerateSubtitlesParams): Promise<GenerateSubtitlesResult> {
  const { setTranscription } = useTaskStore.getState();
  // Ensure translation slice is not considered active during transcription-only
  useTaskStore
    .getState()
    .setTranslation({ inProgress: false, isCompleted: false });
  useUrlStore.getState().clearError();

  // Initialize progress tracking (transcription-only)
  registerStage5CreditRefreshOperation(operationId);
  setTranscription({
    id: operationId,
    stage: i18n.t('generateSubtitles.status.starting'),
    percent: 0,
    inProgress: true,
    isCompleted: false,
    workflowOwner,
  });

  try {
    // Prepare options for subtitle generation
    const opts: any = { targetLanguage, streamResults: true };
    const videoState = useVideoStore.getState();
    const sourceMediaPath =
      videoState.originalPath ??
      videoState.path ??
      videoFilePath ??
      (videoFile as any)?.path ??
      (videoFile as any)?._originalPath ??
      null;
    const durableRecoverySeed = buildGenerateSubtitlesDurableRecoverySeed({
      videoFile,
      sourceUrl: videoState.sourceUrl ?? null,
    });
    if (sourceMediaPath) {
      opts.sourceMediaPath = sourceMediaPath;
    }
    if (
      durableRecoverySeed &&
      (videoState.sourceUrl || !opts.sourceMediaPath)
    ) {
      opts.durableRecoverySeed = durableRecoverySeed;
    }
    if (videoFilePath) {
      opts.videoPath = videoFilePath;
    } else if (videoFile) {
      opts.videoFile = videoFile;
    }
    opts.operationId = operationId;
    if (previewEndSec && previewEndSec > 0) {
      opts.previewEndSec = previewEndSec;
    }

    // Generate subtitles
    const result = await SubtitlesIPC.generate(opts);

    if (!result.success && result.partialSegments?.length) {
      useSubStore.getState().applyTranscriptionProgress(result.partialSegments);
      useSubStore
        .getState()
        .applyTranslations(result.partialSegments, { markDirty: true });
    }

    if (result.subtitles) {
      const finalSegments: SrtSegment[] =
        Array.isArray(result.segments) && result.segments.length > 0
          ? result.segments
          : parseSrt(result.subtitles);
      // Mark as freshly generated for the current video
      const { originalPath, path, sourceUrl, file } = useVideoStore.getState();
      const vpath = originalPath ?? path ?? videoFilePath ?? null;
      try {
        await detachSourceLinkedSubtitleOwnership({
          sourceVideoPath: vpath,
          sourceVideoAssetIdentity:
            useVideoStore.getState().sourceAssetIdentity ?? null,
          sourceUrl,
        });
      } catch (detachErr) {
        console.error(
          '[subtitleGeneration] Failed to detach old source-linked subtitles before saving fresh transcription:',
          detachErr
        );
      }
      let documentMeta = null;
      try {
        const documentSaveResult = await FileIPC.saveSubtitleDocumentRecord({
          segments: finalSegments,
          title: file?.name ?? null,
          sourceVideoPath: vpath,
          sourceVideoAssetIdentity:
            useVideoStore.getState().sourceAssetIdentity ?? null,
          sourceUrl,
          subtitleKind: 'transcription',
          transcriptionEngine: result.transcriptionEngine ?? null,
          transcriptionCoverage: result.transcriptionCoverage,
        });
        if (documentSaveResult.success && documentSaveResult.document) {
          documentMeta = documentSaveResult.document;
        }
      } catch (documentError) {
        console.error(
          '[subtitleGeneration] Failed to create subtitle document:',
          documentError
        );
      }
      let libraryMeta = null;
      try {
        libraryMeta = await storeGeneratedSubtitleArtifact({
          content: result.subtitles,
          segments: finalSegments,
          kind: 'transcription',
          sourceVideoPath: vpath,
          sourceUrl,
          titleHint: file?.name ?? null,
        });
      } catch (storeErr) {
        console.error(
          '[subtitleGeneration] Failed to store transcription history:',
          storeErr
        );
      }
      useSubStore
        .getState()
        .load(
          finalSegments,
          null,
          'fresh',
          vpath,
          result.transcriptionEngine ?? null,
          libraryMeta,
          undefined,
          documentMeta
        );
      useSubStore
        .getState()
        .setTranscriptionCoverage(result.transcriptionCoverage ?? null);

      setTranscription({
        id: operationId,
        stage: i18n.t('generateSubtitles.status.completed'),
        percent: 100,
        inProgress: false,
        isCompleted: true,
        workflowOwner,
      });

      return { success: true, subtitles: result.subtitles };
    } else {
      // Handle failure or cancellation
      const errorMsg =
        typeof result.error === 'string' ? result.error.trim() : '';
      const failure = resolveTaskFailure({
        error: errorMsg,
        cancelled: Boolean(result.cancelled),
        operationId,
        task: 'transcription',
      });
      const cancelled = failure.cancelled;
      const stage = failure.stage;
      const percent = cancelled ? 0 : 100;

      if (!cancelled && errorMsg) {
        logError('transcribe', errorMsg, {
          operationId,
          targetLanguage,
          hasVideoFilePath: Boolean(videoFilePath),
          videoFileName: videoFile?.name,
        });
      }

      if (failure.banner) {
        useUrlStore.getState().setOperationError(failure.banner);
      }

      setTranscription({
        id: operationId,
        stage,
        percent,
        inProgress: false,
        isCompleted: false,
        workflowOwner,
      });

      return { success: false, cancelled, error: failure.stage };
    }
  } catch (error) {
    logError('transcribe', error, {
      operationId,
      targetLanguage,
      hasVideoFilePath: Boolean(videoFilePath),
      videoFileName: videoFile?.name,
    });
    const failure = resolveTaskFailure({
      error,
      cancelled: isExplicitCancellation(error),
      operationId,
      task: 'transcription',
    });
    const cancelled = failure.cancelled;

    if (failure.banner) {
      useUrlStore.getState().setOperationError(failure.banner);
    }

    setTranscription({
      id: operationId,
      stage: failure.stage,
      percent: cancelled ? 0 : 100,
      inProgress: false,
      isCompleted: false,
      workflowOwner,
    });

    return { success: false, cancelled, error: failure.stage };
  }
}

export async function startTranscriptionFlow({
  videoFile,
  videoFilePath,
  durationSecs,
  hoursNeeded,
  operationId,
  metadataStatus,
  workflowOwner = 'default',
  openEditPanelOnStart = true,
  previewEndSec,
}: {
  videoFile: File | null;
  videoFilePath: string | null;
  durationSecs: number | null;
  hoursNeeded: number | null;
  operationId: string;
  metadataStatus?: {
    status?: 'idle' | 'fetching' | 'waiting' | 'success' | 'failed';
    code?: string;
    message?: string;
  };
  workflowOwner?: 'default' | 'highlight';
  openEditPanelOnStart?: boolean;
  /** Free preview: transcribe only the first N seconds the balance covers. */
  previewEndSec?: number;
}): Promise<GenerateSubtitlesResult> {
  const videoState = useVideoStore.getState();
  const sourceVideoPath =
    videoFilePath ??
    videoState.originalPath ??
    videoState.path ??
    (videoFile as any)?.path ??
    (videoFile as any)?._originalPath ??
    null;

  if (
    sourceVideoPath &&
    !(await isSourceVideoPathAccessible(sourceVideoPath))
  ) {
    const message = getSourceVideoUnavailableMessage();
    useUrlStore.getState().setOperationError(message);
    await SystemIPC.showMessage(message, { type: 'error' });
    return { success: false };
  }

  // Validate inputs before prompting to replace the currently mounted subtitle.
  const validation = validateGenerationInputs(
    videoFile,
    videoFilePath,
    durationSecs,
    hoursNeeded,
    metadataStatus
  );

  if (!validation.isValid) {
    const msg =
      validation.errorMessage || i18n.t('generateSubtitles.calculatingCost');
    await SystemIPC.showMessage(msg, { type: 'warning' });
    return { success: false };
  }

  // Some workflows want Edit visible immediately, even before any subtitles
  // have mounted. Highlight passes false so the blank editor stays hidden
  // until mounted subtitles trigger the shared auto-open rule.
  if (openEditPanelOnStart) {
    try {
      const { setEditPanelOpen } = useUIStore.getState();
      setEditPanelOpen(true);
    } catch {
      // Do nothing
    }
  }

  // If there are mounted subtitles, prompt to save/discard before proceeding
  const hasMounted = useSubStore.getState().order.length > 0;
  if (hasMounted) {
    const choice = await openUnsavedSrtConfirm();
    if (choice === 'cancel') return { success: false };
    if (choice === 'save') {
      const saveResult = await saveCurrentSubtitles();
      if (!didSaveSubtitleFile(saveResult)) return { success: false };
    }
    clearMountedSrtShared();
    try {
      useVideoStore.getState().clearDubbedMedia();
    } catch {
      // Ignore inability to clear dubbed media
    }
  }

  // Whole-file run: the only kind of transcription a refusal may be quoted.
  if (!previewEndSec) {
    registerFullTranscriptionSeconds(operationId, durationSecs);
  }

  return executeSubtitleGeneration({
    videoFile,
    videoFilePath,
    targetLanguage: 'original',
    operationId,
    workflowOwner,
    previewEndSec,
  });
}

// Removed old inline save; centralized in utils/saveSubtitles.ts

function clearMountedSrtShared() {
  unmountCurrentSubtitles();
  useTaskStore.getState().setTranslation({
    id: null,
    stage: '',
    percent: 0,
    inProgress: false,
    isCompleted: false,
    batchStartIndex: undefined,
  });
  useTaskStore.getState().setTranscription({
    id: null,
    stage: '',
    percent: 0,
    inProgress: false,
    isCompleted: false,
  });
}

export function validateGenerationInputs(
  videoFile: File | null,
  videoFilePath: string | null,
  durationSecs: number | null,
  hoursNeeded: number | null,
  metadataStatus?: {
    status?: 'idle' | 'fetching' | 'waiting' | 'success' | 'failed';
    code?: string;
    message?: string;
  } | null
): { isValid: boolean; errorMessage?: string } {
  if (!videoFile && !videoFilePath) {
    return {
      isValid: false,
      errorMessage: i18n.t('generateSubtitles.validation.pleaseSelectVideo'),
    };
  }

  if (metadataStatus) {
    if (metadataStatus.code === 'icloud-placeholder') {
      return {
        isValid: false,
        errorMessage: i18n.t(
          'generateSubtitles.validation.icloudPlaceholder',
          'This file is stored in iCloud. In Finder, click “Download” and wait for the cloud icon to finish, then try again.'
        ),
      };
    }
    if (
      metadataStatus.status === 'fetching' ||
      metadataStatus.status === 'waiting'
    ) {
      return {
        isValid: false,
        errorMessage: i18n.t('generateSubtitles.validation.processingDuration'),
      };
    }
    if (
      metadataStatus.status === 'failed' &&
      metadataStatus.message &&
      metadataStatus.message.trim().length > 0
    ) {
      return {
        isValid: false,
        errorMessage: metadataStatus.message,
      };
    }
  }

  if (durationSecs === null || durationSecs <= 0 || hoursNeeded === null) {
    return {
      isValid: false,
      errorMessage: i18n.t('generateSubtitles.validation.processingDuration'),
    };
  }

  return { isValid: true };
}
