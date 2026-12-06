import type {
  FreePreview,
  FreePreviewStatus,
} from '../state/free-preview-store';

/**
 * Resolve the next preview status without clobbering an explicit user dismissal
 * when background transcription/translation transitions finish.
 */
export function resolveNextFreePreviewStatus({
  nextStatus,
  previousStatus,
}: {
  nextStatus: FreePreviewStatus;
  previousStatus?: FreePreviewStatus | null;
}): FreePreviewStatus {
  if (
    previousStatus === 'dismissed' &&
    (nextStatus === 'offer' ||
      nextStatus === 'failed' ||
      nextStatus === 'translating')
  ) {
    return 'dismissed';
  }
  return nextStatus;
}

/**
 * Emit `free_preview_ready` once when a preview transitions into the visible
 * `'offer'` state. Never emit while silently recording crash-recovery coverage,
 * when already in `'offer'`, or when the user already dismissed the offer.
 */
export function shouldEmitFreePreviewReady({
  nextStatus,
  previousStatus,
  silent = false,
}: {
  nextStatus: FreePreviewStatus;
  previousStatus?: FreePreviewStatus | null;
  silent?: boolean;
}): boolean {
  if (silent) return false;
  if (nextStatus !== 'offer') return false;
  if (previousStatus === 'dismissed' || previousStatus === 'offer') {
    return false;
  }
  return true;
}

/**
 * Only track `credit_checkout_button_shown` for the free-preview offer when
 * the offer card is actually visible and requires a purchase.
 */
export function shouldTrackFreePreviewCheckoutShown(
  preview: Pick<FreePreview, 'status'> | null | undefined,
  canFinishNow: boolean
): boolean {
  return Boolean(
    preview &&
    preview.status !== 'dismissed' &&
    preview.status !== 'translating' &&
    !canFinishNow
  );
}

/**
 * Show the in-player preview-cutoff nudge once playback reaches the end of an
 * active, unfinished preview.
 */
export function shouldShowPreviewCutoffNudge({
  preview,
  currentTime,
}: {
  preview:
    | Pick<FreePreview, 'coveredSecs' | 'durationSecs' | 'status'>
    | null
    | undefined;
  currentTime: number;
}): boolean {
  if (!preview) return false;
  if (preview.status !== 'offer') return false;
  if (!(preview.coveredSecs > 0)) return false;
  if (preview.durationSecs <= preview.coveredSecs) return false;
  return Number.isFinite(currentTime) && currentTime >= preview.coveredSecs - 1;
}
