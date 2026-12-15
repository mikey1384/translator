import { useEffect, useRef } from 'react';
import { css } from '@emotion/css';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  intoLanguageName,
  sentenceLanguageName,
} from '../../utils/languageName';
import PreviewSampleButton from './PreviewSampleButton';
import Button from '../Button';
import { useCreditCheckout } from '../BuyCreditsButton';
import { useCreditStore, useUIStore, useVideoStore } from '../../state';
import {
  freePreviewKey,
  useFreePreviewStore,
  type FreePreview,
} from '../../state/free-preview-store';
import {
  creditsToStart,
  offerNoneBodyKind,
  packToFinish,
  previewMinuteSplit,
} from '../../utils/freePreview';
import { resolveCreditBalanceState } from '../../utils/creditBalanceState';
import {
  freePreviewPlanningCredits,
  resumeFreePreview,
} from '../../utils/freePreviewRun';
import { shouldTrackFreePreviewCheckoutShown } from '../../utils/freePreviewState';
import * as SystemIPC from '../../ipc/system';
import { logButton } from '../../utils/logger';
import { colors, fonts } from '../../styles';
import { formatUsd } from '../../utils/formatUsd';
import CheckoutCurrencyNote from '../CheckoutCurrencyNote';
import { localizeDigits } from '../../utils/formatNumbers';
import type { FreePreviewDismissReasonEvent } from '@shared-types/app';

const card = css`
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  & button {
    white-space: normal;
    overflow-wrap: anywhere;
    max-width: 100%;
    height: auto;
  }
  & button svg {
    flex-shrink: 0;
  }
  padding: 18px 20px;
  border-radius: 18px;
  background: ${colors.surface};
  border: 1px solid ${colors.borderStrong};
  animation: freePreviewRise 0.35s cubic-bezier(0.2, 0.7, 0.2, 1) both;

  @keyframes freePreviewRise {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    animation: none;
  }

  @media (max-width: 760px) {
    flex-direction: column;
    align-items: stretch;
  }
`;

const textCol = css`
  flex: 1 1 275px;
  @media (max-width: 760px) {
    flex-basis: auto;
  }
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
`;

const title = css`
  margin: 0;
  font-family: ${fonts.display};
  font-size: 1.2rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: ${colors.text};
`;

const body = css`
  margin: 0;
  font-size: 0.9rem;
  line-height: 1.45;
  color: ${colors.textDim};
`;

const actions = css`
  display: flex;
  gap: 10px;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
  flex-wrap: wrap;
`;

const quietLine = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px;
  border-radius: 16px;
  background: ${colors.surface};
  border: 1px solid ${colors.border};
  font-size: 0.9rem;
  color: ${colors.textDim};
`;

const dot = css`
  width: 7px;
  height: 7px;
  border-radius: 4px;
  background: ${colors.primary};
  flex: none;
  margin-inline-end: 10px;
`;

const dismissedCol = css`
  display: flex;
  flex-direction: column;
  gap: 8px;
`;

const reasonRow = css`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 0 16px;
  font-size: 0.85rem;
  color: ${colors.textDim};
`;

// Quieter than a button: the question is optional and must not compete
// with the workspace's real actions.
const reasonChip = css`
  appearance: none;
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid ${colors.border};
  background: transparent;
  color: ${colors.text};
  font: inherit;
  font-size: 0.82rem;
  line-height: 1.3;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background 0.15s ease;

  &:hover {
    border-color: ${colors.borderStrong};
    background: ${colors.surface};
  }

  &:focus-visible {
    outline: 2px solid ${colors.primary};
    outline-offset: 2px;
  }
`;

/** How long the "What held you back?" question waits for a tap. */
const REASON_ASK_MS = 30_000;

export type DismissReason = {
  event: FreePreviewDismissReasonEvent;
  label: (t: TFunction) => string;
};

const REASON_PRICE: DismissReason = {
  event: 'free_preview_dismiss_price',
  label: t => t('freePreview.reasonPrice', 'The price'),
};
const REASON_TRYING: DismissReason = {
  event: 'free_preview_dismiss_trying',
  label: t => t('freePreview.reasonTrying', 'Just trying it out'),
};
/** After watching a preview. */
export const REASONS_AFTER_PREVIEW: DismissReason[] = [
  REASON_PRICE,
  {
    event: 'free_preview_dismiss_quality',
    label: t => t('freePreview.reasonQuality', 'Subtitle quality'),
  },
  {
    event: 'free_preview_dismiss_enough',
    label: t => t('freePreview.reasonEnough', 'The preview was enough'),
  },
  REASON_TRYING,
];
/** When nothing was subtitled, so there is no quality to judge. */
const REASONS_WITHOUT_PREVIEW: DismissReason[] = [
  REASON_PRICE,
  {
    event: 'free_preview_dismiss_download_only',
    label: t => t('freePreview.reasonDownloadOnly', 'I only wanted the video'),
  },
  REASON_TRYING,
];

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`;
}

function formatRefreshDate(isoDay: string, locale: string): string {
  const date = new Date(`${isoDay}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return isoDay;
  try {
    return new Intl.DateTimeFormat(locale, {
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(date);
  } catch {
    return isoDay;
  }
}

/** The preview for what is open, if one is waiting on the user. */
export function useActiveFreePreview(): FreePreview | null {
  const key = useVideoStore(s =>
    freePreviewKey({
      originalPath: s.originalPath,
      path: s.path,
      sourceUrl: s.sourceUrl,
    })
  );
  return useFreePreviewStore(s => (key ? (s.items[key] ?? null) : null));
}

/** True while the offer card carries the screen's one yellow action. */
export function useFreePreviewOfferShowing(): boolean {
  const preview = useActiveFreePreview();
  return Boolean(
    preview &&
    preview.status !== 'dismissed' &&
    preview.status !== 'translating'
  );
}

export default function FreePreviewOffer() {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language || 'en';
  const preview = useActiveFreePreview();
  const credits = useCreditStore(s => s.credits);
  const authoritative = useCreditStore(s => s.authoritative);
  const monthlyFree = useCreditStore(s => s.monthlyFree);
  const creditsLoading = useCreditStore(s => s.loading);
  const history = useCreditStore(s => s.history);
  const offline = useCreditStore(s => s.offline);
  const checkoutPending = useCreditStore(s => s.checkoutPending);
  const checkoutUnresolved = useCreditStore(s => s.checkoutUnresolved);
  const checkPaymentNow = useCreditStore(s => s.checkPaymentNow);
  const quality = useUIStore(s => s.qualityTranslation);
  const setStatus = useFreePreviewStore(s => s.setStatus);
  const askingKey = useFreePreviewStore(s => s.dismissReasonPromptKey);
  const requestDismissReasonPrompt = useFreePreviewStore(
    s => s.requestDismissReasonPrompt
  );
  const clearDismissReasonPrompt = useFreePreviewStore(
    s => s.clearDismissReasonPrompt
  );
  // The preview whose "Not now" was just tapped: one optional question,
  // gone after a tap, after a while, or with the video.
  useEffect(() => {
    if (!askingKey) return;
    const timer = setTimeout(
      () => clearDismissReasonPrompt(askingKey),
      REASON_ASK_MS
    );
    return () => clearTimeout(timer);
  }, [askingKey, clearDismissReasonPrompt]);

  const remainingSecs = preview
    ? Math.max(0, preview.durationSecs - preview.coveredSecs)
    : 0;
  const balance =
    typeof credits === 'number' ? freePreviewPlanningCredits(credits) : 0;
  const {
    pack,
    quantity,
    price: priceUsd,
    coversAll,
  } = packToFinish({
    remainingSecs,
    credits: balance,
    qualityEnabled: Boolean(quality),
  });
  const canFinishNow =
    authoritative && balance >= creditsToStart(remainingSecs, Boolean(quality));

  const { loading, start } = useCreditCheckout({
    packId: pack.id,
    quantity,
    placement: 'free-preview-offer',
    trackShown: shouldTrackFreePreviewCheckoutShown(preview, canFinishNow),
    onCheckoutCreated: () => {
      if (preview) setStatus(preview.key, 'checkout');
    },
  });

  // Paid: pick up where the preview stopped once the minutes cover the rest.
  useEffect(() => {
    if (!preview || preview.status !== 'checkout') return;
    if (canFinishNow) void resumeFreePreview(preview.key);
  }, [preview, canFinishNow]);

  // Checkout closed without paying: the offer comes back.
  const wasWaiting = useRef(false);
  useEffect(() => {
    const waiting = checkoutPending || checkoutUnresolved;
    if (
      wasWaiting.current &&
      !waiting &&
      preview?.status === 'checkout' &&
      !canFinishNow
    ) {
      setStatus(preview.key, 'offer');
    }
    wasWaiting.current = waiting;
  }, [checkoutPending, checkoutUnresolved, preview, canFinishNow, setStatus]);

  if (!preview || preview.status === 'translating') return null;

  const { covered, total, remaining } = previewMinuteSplit(preview);
  const price = formatUsd(priceUsd, locale);
  const languageName = sentenceLanguageName(
    t(`languages.${preview.language}`, { defaultValue: preview.language }),
    locale
  );
  const languageInto = intoLanguageName(preview.language, languageName, locale);

  const finishNow = () => {
    logButton('free_preview_finish_now');
    void resumeFreePreview(preview.key);
  };
  const buy = () => {
    if (preview.status === 'offer')
      void SystemIPC.trackHandoffEvent('preview_sample_card_clicked').catch(
        () => {}
      );
    logButton('free_preview_finish_buy', { packId: pack.id });
    void SystemIPC.trackPurchaseEvent('free_preview_offer_clicked', {
      packId: pack.id,
      placement: 'free-preview-offer',
    }).catch(() => {});
    void start();
  };
  const notNow = () => {
    logButton('free_preview_not_now');
    setStatus(preview.key, 'dismissed');
    void SystemIPC.trackPurchaseEvent('free_preview_dismissed', {
      placement: 'free-preview-offer',
    }).catch(() => {});
    // Only a declined purchase has a reason worth asking about.
    if (!canFinishNow && preview.status !== 'failed') {
      requestDismissReasonPrompt(preview.key);
    }
  };
  const answer = (reason: DismissReason) => {
    logButton('free_preview_dismiss_reason', { reason: reason.event });
    clearDismissReasonPrompt(preview.key);
    void SystemIPC.trackHandoffEvent(reason.event).catch(() => {});
  };

  if (preview.status === 'dismissed') {
    const reasons =
      askingKey === preview.key
        ? preview.coveredSecs > 0
          ? REASONS_AFTER_PREVIEW
          : REASONS_WITHOUT_PREVIEW
        : null;
    const quiet = (
      <div className={quietLine} role="status">
        <span style={{ display: 'flex', alignItems: 'center', minWidth: 0 }}>
          <span className={dot} aria-hidden="true" />
          {preview.coveredSecs > 0
            ? t(
                'freePreview.quietPreview',
                'Preview · {{covered}} of {{total}} min',
                {
                  covered,
                  total,
                }
              )
            : t('freePreview.quietNone', 'Not subtitled yet · {{total}} min', {
                total,
              })}
        </span>
        <Button
          variant="text"
          size="sm"
          onClick={canFinishNow ? finishNow : buy}
          disabled={loading}
        >
          {preview.coveredSecs > 0
            ? canFinishNow
              ? t('freePreview.finishShort', 'Finish the video')
              : t('freePreview.finishShortPrice', 'Finish for {{price}}', {
                  price,
                })
            : // Nothing was started, so there is nothing to "finish".
              canFinishNow
              ? t('home.makeItSpeak', 'Translate to {{language}}', {
                  language: languageName,
                  languageInto,
                })
              : t(
                  'freePreview.noneCta',
                  'Translate to {{language}} · {{price}}',
                  { language: languageName, languageInto, price }
                )}
        </Button>
      </div>
    );
    if (!reasons) return quiet;
    return (
      <div className={dismissedCol}>
        {quiet}
        <div className={reasonRow} role="group">
          <span>{t('freePreview.reasonAsk', 'What held you back?')}</span>
          {reasons.map(reason => (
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

  if (preview.status === 'checkout') {
    return (
      <div className={card} role="status" aria-live="polite">
        <div className={textCol}>
          {checkoutUnresolved ? (
            <>
              {/* Pix, UPI and bank confirmations can land minutes later. */}
              <p className={title}>
                {t(
                  'freePreview.checkoutAwaitingTitle',
                  'Waiting for payment confirmation'
                )}
              </p>
              <p className={body}>
                {t(
                  'freePreview.checkoutAwaitingBody',
                  'Some payment methods take a few minutes to confirm. Translator keeps checking and picks up right where it left off once your payment is confirmed.'
                )}
              </p>
            </>
          ) : (
            <>
              <p className={title}>
                {t(
                  'freePreview.checkoutTitle',
                  'Finish paying in your browser'
                )}
              </p>
              <p className={body}>
                {t(
                  'freePreview.checkoutBody',
                  'We opened a secure Stripe checkout for {{price}}. Translator picks up right where it left off as soon as it’s done. No need to click anything here.',
                  { price }
                )}
              </p>
            </>
          )}
        </div>
        <div className={actions}>
          {checkoutUnresolved ? (
            <Button variant="primary" onClick={checkPaymentNow}>
              {t('credits.checkPaymentNow', 'Check now')}
            </Button>
          ) : null}
          <Button
            variant="secondary"
            onClick={() => setStatus(preview.key, 'offer')}
          >
            {t('freePreview.checkoutBack', 'Back')}
          </Button>
        </div>
      </div>
    );
  }

  if (preview.status === 'resuming') {
    return (
      <div className={card} role="status" aria-live="polite">
        <div className={textCol}>
          <p className={title}>
            {t('freePreview.resumingTitle', 'Finishing the video')}
          </p>
          <p className={body}>
            {t(
              'freePreview.resumingBody',
              'Resuming at {{time}} and translating the rest into {{language}}…',
              {
                time: localizeDigits(formatClock(preview.coveredSecs)),
                language: languageName,
                languageInto,
              }
            )}
          </p>
        </div>
      </div>
    );
  }

  const failed = preview.status === 'failed';
  const headline = failed
    ? t('freePreview.failedTitle', 'Finishing stopped')
    : preview.coveredSecs > 0
      ? t(
          'freePreview.offerTitle',
          'That was the first {{covered}} of {{total}} minutes.',
          {
            covered,
            total,
            count: total,
          }
        )
      : t('freePreview.noneTitle', 'This video is {{total}} minutes.', {
          total,
          count: total,
        });

  const noneBodyKind = offerNoneBodyKind({
    // The same balance reading as the minutes pill and Settings.
    balanceState: resolveCreditBalanceState({
      credits,
      loading: creditsLoading,
      monthlyFree,
      history,
      offline,
    }),
    hasMonthlyFree: Boolean(monthlyFree),
  });
  let detail: string;
  if (failed && !canFinishNow) {
    detail = t(
      'freePreview.failedNeedMinutes',
      'Everything finished so far is kept. You need more minutes to finish the remaining {{remaining}} minutes.',
      { remaining, count: remaining }
    );
  } else if (failed && preview.failure === 'network') {
    detail = t(
      'freePreview.failedNetwork',
      'The connection dropped. Everything finished so far is kept. Try again when you’re back online.'
    );
  } else if (failed) {
    detail = t(
      'freePreview.failedBody',
      'Everything finished so far is kept. Try again to finish the rest.'
    );
  } else if (canFinishNow) {
    detail = t(
      'freePreview.enoughBody',
      'You have enough minutes to finish the remaining {{remaining}} minutes now.',
      { remaining, count: remaining }
    );
  } else if (preview.coveredSecs > 0) {
    detail = coversAll
      ? t(
          'freePreview.offerBody',
          'We estimate the {{price}} pack will cover the remaining {{remaining}} min. Keep unused credits for your next video.',
          { price, remaining, count: remaining }
        )
      : t(
          'freePreview.offerBodyLong',
          'The {{price}} pack covers most of the remaining {{remaining}} minutes.',
          { price, remaining, count: remaining }
        );
  } else if (noneBodyKind === 'welcomePending') {
    // The same words as Settings; the button below carries the price.
    detail = t(
      'credits.welcomePendingNote',
      'Your free minutes are on the way. They usually arrive the next time you open Translator.'
    );
  } else if (noneBodyKind === 'nextFree' && monthlyFree) {
    // Not "your free minutes are used up": someone who bought minutes may
    // never have had this month's top-up. A low balance does get the next one.
    detail = t(
      'freePreview.noneBodyNextFree',
      'Free minutes renew on {{date}}, or translate to {{language}} now for {{price}}.',
      {
        date: formatRefreshDate(monthlyFree.refreshesOn, locale),
        language: languageName,
        languageInto,
        price,
      }
    );
  } else {
    detail = t(
      'freePreview.noneBody',
      'Translate the whole video to {{language}} for {{price}}.',
      { language: languageName, languageInto, price }
    );
  }

  const primaryLabel = canFinishNow
    ? failed
      ? t('freePreview.retry', 'Try again')
      : t('freePreview.finishShort', 'Finish the video')
    : preview.coveredSecs > 0
      ? t('freePreview.finishCta', 'Finish the video · {{price}}', { price })
      : t('freePreview.noneCta', 'Translate to {{language}} · {{price}}', {
          language: languageName,
          languageInto,
          price,
        });

  return (
    <div className={card} role="region" aria-label={headline}>
      <div className={textCol}>
        <p className={title}>{headline}</p>
        <p className={body}>{detail}</p>
        {canFinishNow ? null : <CheckoutCurrencyNote />}
        {preview.status === 'offer' &&
        preview.coveredSecs > 0 &&
        preview.coveredSecs < preview.durationSecs &&
        authoritative &&
        !canFinishNow &&
        !loading ? (
          <PreviewSampleButton preview={preview} />
        ) : null}
      </div>
      <div className={actions}>
        <Button
          variant="primary"
          size="lg"
          onClick={canFinishNow ? finishNow : buy}
          disabled={loading}
        >
          {loading ? t('credits.redirectingToPayment') : primaryLabel}
        </Button>
        <Button variant="secondary" size="lg" onClick={notNow}>
          {t('freePreview.notNow', 'Not now')}
        </Button>
      </div>
    </div>
  );
}
