import type {
  HandoffFunnelEvent,
  PurchaseFunnelEvent,
  PurchasePlacement,
} from '@shared-types/app';

export const SAMPLE_UI_EVENTS = [
  'preview_sample_eligible',
  'preview_sample_started',
  'preview_sample_watched',
  'preview_sample_card_clicked',
  'preview_sample_player_clicked',
] as const satisfies readonly HandoffFunnelEvent[];

export const SAMPLE_EVENTS: ReadonlySet<string> = new Set([
  ...SAMPLE_UI_EVENTS,
  'preview_sample_checkout',
  'preview_sample_paid',
  'preview_sample_finished',
  'preview_sample_checkout_after_watch',
  'preview_sample_paid_after_watch',
]);

// Local flags only. Count each step once per new installation in its first
// seven days, across restarts and tabs. No identifiers go into the counts.
export type SampleWeek = { opened: number; seen: string[] };
export function nextSampleWeek(
  week: SampleWeek | undefined,
  event: string,
  now: number
): SampleWeek | null {
  if (
    !week ||
    !SAMPLE_EVENTS.has(event) ||
    now < week.opened ||
    now - week.opened >= 7 * 86400000 ||
    week.seen.includes(event)
  )
    return null;
  const seen = (step: string) => week.seen.includes('preview_sample_' + step);
  if (event !== 'preview_sample_eligible' && !seen('eligible')) return null;
  if (event === 'preview_sample_watched' && !seen('started')) return null;
  if (
    event === 'preview_sample_checkout' &&
    !seen('card_clicked') &&
    !seen('player_clicked')
  )
    return null;
  if (event === 'preview_sample_paid' && !seen('checkout')) return null;
  if (event === 'preview_sample_finished' && !seen('paid')) return null;
  if (
    event === 'preview_sample_checkout_after_watch' &&
    (!seen('watched') || !seen('checkout') || seen('paid'))
  )
    return null;
  if (
    event === 'preview_sample_paid_after_watch' &&
    (!seen('checkout_after_watch') || !seen('paid'))
  )
    return null;
  return { ...week, seen: [...week.seen, event] };
}
export function sampleMilestones(
  event: PurchaseFunnelEvent,
  placement?: PurchasePlacement
): string[] {
  if (placement !== 'free-preview-offer') return [];
  if (event === 'credit_checkout_session_created')
    return ['preview_sample_checkout', 'preview_sample_checkout_after_watch'];
  if (event === 'credit_checkout_completed')
    return ['preview_sample_paid', 'preview_sample_paid_after_watch'];
  if (event === 'free_preview_completed') return ['preview_sample_finished'];
  return [];
}
