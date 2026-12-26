import { IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { webVideoDiscoveries } from './web-video-handlers.js';
import type { WebVideoBrowserLease } from '../services/web-video-model.js';
import { processVideoUrl } from '../services/url-processor/index.js';
import { UrlSourceRejectedError } from '../services/url-processor/source-guard.js';
import { normalizeVideoUrlInput } from '../../shared/helpers/video-url.js';
import { v4 as uuidv4 } from 'uuid';
import log from 'electron-log';
import { FileManager } from '../services/file-manager.js';
import type { FFmpegContext } from '../services/ffmpeg-runner.js';
import { CancelledError } from '../../shared/cancelled-error.js';
import {
  isUrlDownloadErrorCode,
  type UrlDownloadErrorCode,
} from '../../shared/constants/index.js';
import { urlDownloadErrorMessage } from '../services/url-processor/error-map.js';
import { recordDownloadFailure } from '../services/url-processor/failure-diagnostics.js';
import type {
  ProcessUrlOptions,
  ProcessUrlResult,
  VideoSuggestionDownloadHistoryMutationRequest,
  VideoSuggestionDownloadHistoryMutationResult,
} from '@shared-types/app';
import {
  acceptPendingUrlResult,
  cleanupAcceptedUrlResultFile,
  discardPendingUrlResult,
  registerAutoCancel,
  finish as registryFinish,
  registerPendingUrlResult,
} from '../active-processes.js';
import { finalizeCancelledUrlOperation } from '../utils/url-operation-finalizers.js';
import {
  isUrlDownloadLibraryFilePath,
  promoteUrlDownload,
  reclaimUrlDownloadLibraryFiles,
} from '../services/url-download-library.js';
import { VideoSuggestionDownloadHistoryManager } from '../services/video-suggestion-download-history.js';
import { settingsStore } from '../store/settings-store.js';
import { isIpcInvokeSenderGone } from '../utils/ipc-sender-liveness.js';
import {
  classifyUrlDownloadFailure,
  classifyUrlSourceType,
  NeedCookiesError,
} from '../services/url-download-funnel.js';
import { trackUrlDownloadFunnelEvent } from '../services/product-analytics.js';

interface UrlHandlerServices {
  fileManager: FileManager;
  ffmpeg: FFmpegContext;
  downloadLibraryDir: string;
}

let fileManagerInstance: FileManager | null = null;
let ffmpegCtx: FFmpegContext | null = null;
let downloadLibraryDir: string | null = null;
let downloadHistoryManager: VideoSuggestionDownloadHistoryManager | null = null;
const leaseCleanupRegistered = new Set<number>();

async function reclaimManagedHistoryPaths(
  filePaths: string[]
): Promise<string[]> {
  if (!downloadLibraryDir || filePaths.length === 0) return [];
  const result = await reclaimUrlDownloadLibraryFiles({
    libraryDir: downloadLibraryDir,
    filePaths,
    logger: log,
  });
  // Only paths confirmed deleted (or already absent) are complete. Refused
  // non-file entries and genuine failures remain owned for a safe later retry.
  return result.reclaimedPaths;
}

async function deleteManagedHistoryPath(
  filePath: string
): Promise<'deleted' | 'already_absent'> {
  if (!downloadLibraryDir) {
    throw new Error('The managed download library is unavailable.');
  }
  const result = await reclaimUrlDownloadLibraryFiles({
    libraryDir: downloadLibraryDir,
    filePaths: [filePath],
    logger: log,
  });
  const normalize = (value: string): string => {
    const resolved = path.resolve(value);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  const key = normalize(filePath);
  if (result.deletedPaths.some(candidate => normalize(candidate) === key)) {
    return 'deleted';
  }
  if (
    result.alreadyAbsentPaths.some(candidate => normalize(candidate) === key)
  ) {
    return 'already_absent';
  }
  throw new Error('The managed download could not be deleted.');
}

export function initializeUrlHandler(services: UrlHandlerServices): void {
  if (
    !services ||
    !services.fileManager ||
    !services.ffmpeg ||
    !String(services.downloadLibraryDir || '').trim()
  ) {
    throw new Error(
      '[url-handler] FileManager, FFmpegContext, and download library required.'
    );
  }
  fileManagerInstance = services.fileManager;
  ffmpegCtx = services.ffmpeg;
  downloadLibraryDir = services.downloadLibraryDir;
  downloadHistoryManager = new VideoSuggestionDownloadHistoryManager({
    persistence: {
      loadPrivateTombstones: () =>
        settingsStore.get('privateDownloadHistoryTombstones', []),
      savePrivateTombstones: hashes =>
        settingsStore.set('privateDownloadHistoryTombstones', hashes),
      loadHistory: () => settingsStore.get('videoSuggestionDownloadHistory'),
      saveHistory: items =>
        settingsStore.set('videoSuggestionDownloadHistory', items),
      loadPendingReclaims: () =>
        settingsStore.get('pendingUrlDownloadLibraryReclaims'),
      savePendingReclaims: filePaths =>
        settingsStore.set('pendingUrlDownloadLibraryReclaims', filePaths),
      loadPendingFileDeletions: () =>
        settingsStore.get('pendingVideoSuggestionFileDeletions'),
      savePendingFileDeletions: intents =>
        settingsStore.set('pendingVideoSuggestionFileDeletions', intents),
    },
    isManagedLibraryPath: filePath =>
      isUrlDownloadLibraryFilePath(services.downloadLibraryDir, filePath),
    reclaimPaths: reclaimManagedHistoryPaths,
    deleteManagedFile: deleteManagedHistoryPath,
    onMaintenanceError: error =>
      log.warn(
        '[url-handler] Download history cleanup will be retried:',
        error
      ),
  });
  log.info(
    `[url-handler] Initialized with persistent download library: ${downloadLibraryDir}`
  );
}

function checkServicesInitialized(): {
  fileManager: FileManager;
  ffmpeg: FFmpegContext;
} {
  if (!fileManagerInstance || !ffmpegCtx) {
    throw new Error('[url-handler] Services not initialized.');
  }
  return { fileManager: fileManagerInstance, ffmpeg: ffmpegCtx };
}

export async function handleProcessUrl(
  event: IpcMainInvokeEvent,
  options: ProcessUrlOptions
): Promise<ProcessUrlResult> {
  const operationId = options?.operationId || uuidv4();
  let infoJsonPath: string | undefined;
  let browser: WebVideoBrowserLease | undefined;
  log.info(`[url-handler] Starting URL operation: ${operationId}`);

  // Progress goes to the tab that started the operation.
  const sendProgress = (progressData: {
    percent: number;
    stage: string;
    error?: string | null;
    errorCode?: UrlDownloadErrorCode;
  }) => {
    if (!event.sender.isDestroyed()) {
      event.sender.send('url-processing-progress', {
        ...progressData,
        operationId,
      });
    }
  };

  if (!options || typeof options.url !== 'string' || !options.url.trim()) {
    log.warn('[url-handler] Invalid URL received');
    // Use sendProgress to report error to UI
    const message = urlDownloadErrorMessage('invalid_url');
    sendProgress({
      percent: 0,
      stage: 'Error',
      error: message,
      errorCode: 'invalid_url',
    });
    return {
      success: false,
      error: message,
      errorCode: 'invalid_url',
      operationId,
    };
  }

  // Accept what people paste: bare domains and links inside shared text.
  const url = normalizeVideoUrlInput(options.url);
  if (!url) {
    log.warn('[url-handler] No http(s) link found in input.');
    const message = urlDownloadErrorMessage('invalid_url');
    sendProgress({
      percent: 0,
      stage: 'Error',
      error: message,
      errorCode: 'invalid_url',
    });
    return {
      success: false,
      error: message,
      errorCode: 'invalid_url',
      operationId,
    };
  }

  const sourceType = classifyUrlSourceType(url);
  void trackUrlDownloadFunnelEvent('url_download_started', { sourceType });

  try {
    sendProgress({ percent: 0, stage: 'Validating' });

    const { fileManager, ffmpeg } = checkServicesInitialized();
    const controller = new AbortController();

    // Register auto-cancel early so generic cancellation can mark this operation
    // before yt-dlp has been spawned and promoted into the registry. The abort
    // signal then stops setup + download as one operation.
    registerAutoCancel(operationId, event.sender, () => {
      if (controller.signal.aborted) return;
      controller.abort();
      log.info(`[url-handler] Cancel triggered for ${operationId}`);
    });

    const selected = options.webVideo
      ? webVideoDiscoveries.get(event.sender.id, url, options.webVideo)
      : undefined;
    browser = selected?.browser;
    if (browser?.cancelled || controller.signal.aborted)
      throw new CancelledError();
    if (selected?.info) {
      infoJsonPath = path.join(
        fileManager.getTempDir(),
        `web-video-${uuidv4()}.json`
      );
      await fsp.mkdir(path.dirname(infoJsonPath), { recursive: true });
      await fsp.writeFile(infoJsonPath, JSON.stringify(selected.info), {
        mode: 0o600,
      });
    }
    if (controller.signal.aborted) throw new CancelledError();

    const result = await processVideoUrl(
      selected?.url || url,
      options.quality || 'mid',
      (progress: { percent: number; stage: string; error?: string | null }) => {
        if (
          /^Downloading(?: audio)?\.\.\.$/.test(progress.stage) &&
          progress.percent > 0
        )
          browser?.close('transfer_started');
        log.info(
          `[url-handler] Progress update: ${progress.stage} - ${progress.percent}%`
        );
        sendProgress(progress);
      },
      operationId,
      {
        fileManager,
        ffmpeg,
      },
      {},
      {
        signal: controller.signal,
        infoJsonPath,
        referer: selected?.referer,
        userAgent: selected?.userAgent,
        cookieSourceUrl: selected ? url : undefined,
      }
    );

    if (result.kind === 'automatic_captions') {
      if (controller.signal.aborted) {
        return await finalizeCancelledUrlOperation({
          operationId,
          discardPendingUrlResult,
          registryFinish,
        });
      }
      // Caption-only recovery is tracked separately from hard failures.
      // Media bytes failed but the result is still useful.
      // mediaFailure is currently hardcoded to 'http_403' because this branch
      // is exclusively the YouTube media-byte 403 recovery path. If a future
      // non-403 caption fallback is added, pass the actual classified media
      // failure instead of hardcoding it here.
      void trackUrlDownloadFunnelEvent('url_download_caption_only', {
        sourceType,
        mediaFailure: 'http_403',
      });
      registryFinish(operationId);
      return {
        success: true,
        subtitles: result.subtitles,
        captionRecovery: {
          kind: 'youtube_automatic_captions',
          mediaFailure: 'http_403',
          languageCode: result.captionLanguageCode,
        },
        title: result.title,
        thumbnailUrl: result.thumbnailUrl,
        channel: result.channel,
        channelUrl: result.channelUrl,
        durationSec: result.durationSec,
        uploadedAt: result.uploadedAt,
        operationId,
      };
    }

    void trackUrlDownloadFunnelEvent('url_download_completed', { sourceType });

    registerPendingUrlResult(operationId, event.sender, result.videoPath);
    rememberPendingUrlTitle(
      operationId,
      selected?.candidate.title || result.title
    );
    if (controller.signal.aborted) {
      return await finalizeCancelledUrlOperation({
        operationId,
        discardPendingUrlResult,
        registryFinish,
      });
    }

    const successResult: ProcessUrlResult = {
      success: true,
      filePath: result.videoPath,
      filename: result.filename,
      title: selected?.candidate.title || result.title,
      webVideoId: selected?.candidate.id,
      thumbnailUrl: result.thumbnailUrl,
      channel: result.channel,
      channelUrl: result.channelUrl,
      durationSec: result.durationSec,
      uploadedAt: result.uploadedAt,
      size: result.size,
      fileUrl: result.fileUrl,
      originalVideoPath: result.originalVideoPath,
      operationId,
    };
    return successResult;
  } catch (error: any) {
    if (error instanceof CancelledError) {
      void trackUrlDownloadFunnelEvent('url_download_cancelled', {
        sourceType,
      });
      return await finalizeCancelledUrlOperation({
        operationId,
        discardPendingUrlResult,
        registryFinish,
      });
    }

    // Refused before any media was fetched (channel/playlist or live). Not a
    // failure: no error progress event, the renderer explains from
    // `rejection`.
    if (error instanceof UrlSourceRejectedError) {
      await discardPendingUrlResult(operationId);
      registryFinish(operationId);
      return {
        success: false,
        error: error.message,
        rejection: { code: error.code },
        operationId,
      };
    }

    if (typeof error === 'string') {
      log.error(`[url-handler] Error is string: ${error}`);
    } else if (typeof error === 'object' && error !== null) {
      log.error(
        `[url-handler] Error object keys: ${Object.keys(error).join(', ')}`
      );

      if (error.stderr) {
        log.error(
          `[url-handler] Error stderr captured (${Buffer.byteLength(String(error.stderr), 'utf8')} bytes; content omitted).`
        );
      }
      if (error.stdout) {
        log.error(
          `[url-handler] Error stdout captured (${Buffer.byteLength(String(error.stdout), 'utf8')} bytes; content omitted).`
        );
      }
      if (error.code) log.error(`[url-handler] Error code: ${error.code}`);
    }

    const rawErrorMessage =
      error?.message ||
      (typeof error === 'string' ? error : 'An unknown error occurred');

    const userFriendlyMessage =
      typeof (error as any)?.userFriendly === 'string' &&
      (error as any).userFriendly.trim().length > 0
        ? ((error as any).userFriendly as string)
        : rawErrorMessage;

    // If upstream flagged NeedCookies, surface that stage instead of generic error
    if (rawErrorMessage === 'NeedCookies') {
      void trackUrlDownloadFunnelEvent('url_download_cookie_required', {
        sourceType,
        cookieCause:
          error instanceof NeedCookiesError ? error.causeCode : 'other',
      });
      sendProgress({ percent: 0, stage: 'NeedCookies' });
      await discardPendingUrlResult(operationId);
      registryFinish(operationId);
      return { success: false, error: 'NeedCookies', operationId };
    }

    // Generic error fallback
    log.error(
      `[url-handler] Download failure reason: ${JSON.stringify(recordDownloadFailure(error, url))}`
    );
    void trackUrlDownloadFunnelEvent('url_download_failed', {
      sourceType,
      failureCategory: classifyUrlDownloadFailure(error),
    });
    const errorCode: UrlDownloadErrorCode = isUrlDownloadErrorCode(
      (error as any)?.userFacingCode
    )
      ? (error as any).userFacingCode
      : 'downloader_failed';
    sendProgress({
      percent: 0,
      stage: 'Error',
      error: userFriendlyMessage,
      errorCode,
    });

    await discardPendingUrlResult(operationId);
    registryFinish(operationId);
    return {
      success: false,
      error: userFriendlyMessage,
      errorCode,
      operationId,
    };
  } finally {
    browser?.close('released');
    if (infoJsonPath)
      await fsp.rm(infoJsonPath, { force: true }).catch(() => {});
  }
}

// Titles of finished downloads awaiting acceptance; the promoted file is
// named after the video. Bounded: entries are dropped once accepted or
// discarded, and the oldest go first if many are never answered.
const pendingUrlTitles = new Map<string, string>();
const MAX_PENDING_URL_TITLES = 50;

function rememberPendingUrlTitle(operationId: string, title: unknown): void {
  const text = String(title || '').trim();
  if (!text) return;
  pendingUrlTitles.set(operationId, text);
  while (pendingUrlTitles.size > MAX_PENDING_URL_TITLES) {
    const oldest = pendingUrlTitles.keys().next().value;
    if (oldest === undefined) break;
    pendingUrlTitles.delete(oldest);
  }
}

function takePendingUrlTitle(operationId: string): string | null {
  const title = pendingUrlTitles.get(operationId) ?? null;
  pendingUrlTitles.delete(operationId);
  return title;
}

export async function handleAcceptProcessedUrl(
  event: IpcMainInvokeEvent,
  operationId: string
): Promise<{ success: boolean; filePath?: string; error?: string }> {
  if (!String(operationId || '').trim()) {
    return { success: false, error: 'Operation ID is required' };
  }

  const pendingFilePath = acceptPendingUrlResult(operationId);
  const title = takePendingUrlTitle(operationId);
  if (!pendingFilePath) {
    return {
      success: false,
      error: 'Processed URL result is no longer available',
    };
  }

  if (!downloadLibraryDir) {
    await cleanupAcceptedUrlResultFile(
      `${operationId}:promotion-unavailable`,
      pendingFilePath
    );
    return {
      success: false,
      error: 'Persistent download storage is not available',
    };
  }

  try {
    const filePath = await promoteUrlDownload({
      sourcePath: pendingFilePath,
      libraryDir: downloadLibraryDir,
      operationId,
      title,
      persistDestinationOwnership: async destinationPath => {
        if (!downloadHistoryManager) {
          throw new Error('Persistent download ownership is not available');
        }
        return downloadHistoryManager.trackPromotedFile(destinationPath);
      },
      logger: log,
    });

    // Promotion persisted a reclaim claim before publishing the final path.
    // If the renderer died or reloaded while we promoted, no one will commit
    // the history entry that owns this file, so reclaim it immediately.
    if (isIpcInvokeSenderGone(event)) {
      log.warn(
        `[url-handler] Renderer gone before accepting handoff of ${operationId}; reclaiming promoted file.`
      );
      await cleanupAcceptedUrlResultFile(
        `${operationId}:sender-gone`,
        filePath
      );
      return {
        success: false,
        error: 'Requesting view is no longer available',
      };
    }
    return { success: true, filePath };
  } catch (error: any) {
    log.error(
      `[url-handler] Failed to promote accepted URL result ${operationId}:`,
      error
    );
    await cleanupAcceptedUrlResultFile(
      `${operationId}:promotion-failed`,
      pendingFilePath
    );
    return {
      success: false,
      error:
        error?.message ||
        'Downloaded video could not be moved into persistent storage',
    };
  }
}

export async function handleDiscardProcessedUrl(
  _event: IpcMainInvokeEvent,
  operationId: string
): Promise<{ success: boolean; error?: string }> {
  if (!String(operationId || '').trim()) {
    return { success: false, error: 'Operation ID is required' };
  }

  pendingUrlTitles.delete(operationId);
  const success = await discardPendingUrlResult(operationId);
  if (!success) {
    return {
      success: false,
      error: 'Processed URL result is no longer available',
    };
  }

  return { success: true };
}

export async function handleCleanupAcceptedProcessedUrl(
  _event: IpcMainInvokeEvent,
  payload: { operationId: string; filePath: string }
): Promise<{ success: boolean; error?: string }> {
  const operationId = String(payload?.operationId || '').trim();
  const filePath = String(payload?.filePath || '').trim();

  if (!operationId) {
    return { success: false, error: 'Operation ID is required' };
  }

  if (!filePath) {
    return { success: false, error: 'File path is required' };
  }

  const success = await cleanupAcceptedUrlResultFile(
    `${operationId}:accepted-stale`,
    filePath
  );
  if (!success) {
    return {
      success: false,
      error: 'Accepted processed URL result could not be scheduled for cleanup',
    };
  }

  return { success: true };
}

function registerLeaseCleanup(event: IpcMainInvokeEvent): void {
  const rendererId = event.sender.id;
  if (leaseCleanupRegistered.has(rendererId)) return;
  leaseCleanupRegistered.add(rendererId);
  event.sender.once('destroyed', () => {
    leaseCleanupRegistered.delete(rendererId);
    void downloadHistoryManager?.releaseRenderer(rendererId);
  });
}

export async function handleMutateVideoSuggestionDownloadHistory(
  event: IpcMainInvokeEvent,
  request: VideoSuggestionDownloadHistoryMutationRequest
): Promise<VideoSuggestionDownloadHistoryMutationResult> {
  if (!downloadHistoryManager || !request?.mutation) {
    return {
      success: false,
      items: [],
      error: 'Persistent download history is not available',
    };
  }
  registerLeaseCleanup(event);
  try {
    const result = await downloadHistoryManager.mutateDetailed({
      rendererId: event.sender.id,
      mutation: request.mutation,
      seedItems: Array.isArray(request.seedItems) ? request.seedItems : [],
      mountedPaths: Array.isArray(request.mountedPaths)
        ? request.mountedPaths
        : [],
    });
    return {
      ...result,
      items: result.items.map(item => ({
        ...item,
        managedLocalFile: Boolean(
          downloadLibraryDir &&
          item.localPath &&
          isUrlDownloadLibraryFilePath(downloadLibraryDir, item.localPath)
        ),
      })),
    };
  } catch (error) {
    log.error('[url-handler] Failed to mutate download history:', error);
    return {
      success: false,
      items: [],
      error:
        error instanceof Error
          ? error.message
          : 'Persistent download history could not be updated',
    };
  }
}

export async function handleSetMountedUrlDownloadLibraryPaths(
  event: IpcMainInvokeEvent,
  payload: { filePaths?: unknown }
): Promise<{ success: boolean; error?: string }> {
  if (!downloadHistoryManager) {
    return {
      success: false,
      error: 'Persistent download history is not available',
    };
  }
  registerLeaseCleanup(event);
  try {
    await downloadHistoryManager.setMountedPaths(
      event.sender.id,
      Array.isArray(payload?.filePaths)
        ? payload.filePaths.filter(
            (filePath): filePath is string => typeof filePath === 'string'
          )
        : []
    );
    return { success: true };
  } catch (error) {
    log.error('[url-handler] Failed to update mounted download leases:', error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'Mounted download leases could not be updated',
    };
  }
}

export function getDownloadHistoryManager(): VideoSuggestionDownloadHistoryManager {
  if (!downloadHistoryManager) throw new Error('storage_failed');
  return downloadHistoryManager;
}
