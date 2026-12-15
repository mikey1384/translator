import { css } from '@emotion/css';
import { useTranslation } from 'react-i18next';
import Button from '../Button';
import { useCreditCheckout } from '../BuyCreditsButton';
import { useCreditStore, useUIStore } from '../../state';
import { useFreePreviewStore } from '../../state/free-preview-store';
import {
  creditsToStart,
  packToFinish,
  previewMinuteSplit,
} from '../../utils/freePreview';
import {
  freePreviewPlanningCredits,
  resumeFreePreview,
} from '../../utils/freePreviewRun';
import { shouldShowPreviewCutoffNudge } from '../../utils/freePreviewState';
import {
  formatClock,
  REASONS_AFTER_PREVIEW,
  useActiveFreePreview,
  type DismissReason,
} from './FreePreviewOffer';
import * as SystemIPC from '../../ipc/system';
import { logButton } from '../../utils/logger';
import { formatUsd } from '../../utils/formatUsd';
import { localizeDigits } from '../../utils/formatNumbers';
import { colors } from '../../styles';

const nudgeWrap = (isFullScreen: boolean) => css`
  position: absolute;
  left: 50%;
  bottom: ${isFullScreen ? '86px' : '64px'};
  transform: translateX(-50%);
  z-index: 25;
  max-width: calc(100% - 28px);
  pointer-events: auto;
`;

const pill = css`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px 12px;
  padding: 9px 14px;
  border-radius: 999px;
  background: rgba(17, 16, 21, 0.92);
  border: 1px solid rgba(255, 216, 77, 0.45);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(10px);
  color: ${colors.text};
  font-size: 0.86rem;
  line-height: 1.35;
`;

const messageText = css`
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 380px;

  @media (max-width: 680px) {
    white-space: normal;
    text-align: center;
  }
`;

const actionsGroup = css`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
`;

const reasonChip = css`
  appearance: none;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid ${colors.borderStrong};
  background: rgba(255, 255, 255, 0.06);
  color: ${colors.text};
  font: inherit;
  font-size: 0.8rem;
  line-height: 1.3;
  cursor: pointer;

  &:hover {
    border-color: ${colors.primary};
    background: rgba(255, 216, 77, 0.14);
  }
`;

export default function VideoPlayerPreviewNudge({
  currentTime,
  isFullScreen,
}: {
  currentTime: number;
  isFullScreen: boolean;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language || 'en';
  const preview = useActiveFreePreview();
  const credits = useCreditStore(s => s.credits);
  const authoritative = useCreditStore(s => s.authoritative);
  const quality = useUIStore(s => s.qualityTranslation);
  const setStatus = useFreePreviewStore(s => s.setStatus);
  const askingKey = useFreePreviewStore(s => s.dismissReasonPromptKey);
  const requestDismissReasonPrompt = useFreePreviewStore(
    s => s.requestDismissReasonPrompt
  );
  const clearDismissReasonPrompt = useFreePreviewStore(
    s => s.clearDismissReasonPrompt
  );

  const remainingSecs = preview
    ? Math.max(0, preview.durationSecs - preview.coveredSecs)
    : 0;
  const balance =
    typeof credits === 'number' ? freePreviewPlanningCredits(credits) : 0;
  const {
    pack,
    quantity,
    price: priceUsd,
  } = packToFinish({
    remainingSecs,
    credits: balance,
    qualityEnabled: Boolean(quality),
  });
  const canFinishNow =
    authoritative && balance >= creditsToStart(remainingSecs, Boolean(quality));

  // FreePreviewOffer owns `credit_checkout_button_shown`; keep trackShown false
  // here so the in-player pill never double-counts shown events.
  const { loading, start } = useCreditCheckout({
    packId: pack.id,
    quantity,
    placement: 'free-preview-offer',
    trackShown: false,
    onCheckoutCreated: () => {
      if (preview) setStatus(preview.key, 'checkout');
    },
  });

  const showOfferPill = shouldShowPreviewCutoffNudge({ preview, currentTime });
  // In fullscreen, FreePreviewOffer below the player isn't visible, so render
  // the optional "What held you back?" chips in-player right after dismissal.
  const showFullscreenReasons =
    isFullScreen &&
    Boolean(
      preview &&
      preview.status === 'dismissed' &&
      preview.coveredSecs > 0 &&
      askingKey === preview.key
    );

  if (!preview || (!showOfferPill && !showFullscreenReasons)) {
    return null;
  }

  if (showFullscreenReasons) {
    const answer = (reason: DismissReason) => {
      logButton('free_preview_dismiss_reason', { reason: reason.event });
      clearDismissReasonPrompt(preview.key);
      void SystemIPC.trackHandoffEvent(reason.event).catch(() => {});
    };

    return (
      <div
        className={nudgeWrap(isFullScreen)}
        data-preview-nudge="true"
        dir="auto"
      >
        <div className={pill} role="group">
          <span>{t('freePreview.reasonAsk', 'What held you back?')}</span>
          {REASONS_AFTER_PREVIEW.map(reason => (
            <button
              key={reason.event}
              type="button"
              className={reasonChip}
              onClick={() => answer(reason)}
            >
              {reason.label(t)}
            </button>
          ))}
        </div>
      </div>
    );
  }

  const { remaining } = previewMinuteSplit(preview);
  const price = formatUsd(priceUsd, locale);
  const cutoffClock = localizeDigits(formatClock(preview.coveredSecs), locale);

  const handleFinish = () => {
    if (canFinishNow) {
      logButton('free_preview_finish_now', { source: 'player-cutoff-nudge' });
      void resumeFreePreview(preview.key);
      return;
    }
    void SystemIPC.trackHandoffEvent('preview_sample_player_clicked').catch(
      () => {}
    );
    logButton('free_preview_finish_buy', {
      packId: pack.id,
      source: 'player-cutoff-nudge',
    });
    void SystemIPC.trackPurchaseEvent('free_preview_offer_clicked', {
      packId: pack.id,
      placement: 'free-preview-offer',
    }).catch(() => {});
    void start();
  };

  const handleNotNow = () => {
    logButton('free_preview_not_now', { source: 'player-cutoff-nudge' });
    setStatus(preview.key, 'dismissed');
    void SystemIPC.trackPurchaseEvent('free_preview_dismissed', {
      placement: 'free-preview-offer',
    }).catch(() => {});
    if (!canFinishNow) {
      requestDismissReasonPrompt(preview.key);
    }
  };

  return (
    <div
      className={nudgeWrap(isFullScreen)}
      data-preview-nudge="true"
      dir="auto"
    >
      <div className={pill} role="status" aria-live="polite">
        <span className={messageText}>
          {t(
            'freePreview.playerCutoffTitle',
            'Preview ended at {{time}} · Finish remaining {{remaining}} min',
            {
              time: cutoffClock,
              remaining,
            }
          )}
        </span>
        <span className={actionsGroup}>
          <Button
            variant="primary"
            size="sm"
            onClick={handleFinish}
            disabled={loading}
          >
            {loading
              ? t('credits.redirectingToPayment')
              : canFinishNow
                ? t('freePreview.playerCutoffFinishNow', 'Finish')
                : t('freePreview.playerCutoffBuy', 'Finish · {{price}}', {
                    price,
                  })}
          </Button>
          <Button
            variant="text"
            size="sm"
            onClick={handleNotNow}
            disabled={loading}
          >
            {t('freePreview.notNow', 'Not now')}
          </Button>
        </span>
      </div>
    </div>
  );
}
