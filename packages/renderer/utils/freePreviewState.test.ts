import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveNextFreePreviewStatus,
  shouldEmitFreePreviewReady,
  shouldShowPreviewCutoffNudge,
  shouldTrackFreePreviewCheckoutShown,
} from './freePreviewState.js';

test('free_preview_ready emits once on translating -> offer and never double-fires or overrides dismissal', () => {
  // Post-transcription silent crash-recovery persistence
  assert.equal(
    shouldEmitFreePreviewReady({
      nextStatus: 'translating',
      previousStatus: null,
      silent: true,
    }),
    false
  );

  // Translation succeeds -> promotes translating to offer and emits once
  assert.equal(
    shouldEmitFreePreviewReady({
      nextStatus: 'offer',
      previousStatus: 'translating',
      silent: false,
    }),
    true
  );

  // Repeated offer save does not double-emit
  assert.equal(
    shouldEmitFreePreviewReady({
      nextStatus: 'offer',
      previousStatus: 'offer',
      silent: false,
    }),
    false
  );

  // Offer-only run (0s covered) emits once from null -> offer
  assert.equal(
    shouldEmitFreePreviewReady({
      nextStatus: 'offer',
      previousStatus: null,
      silent: false,
    }),
    true
  );

  // Failed translation does not emit free_preview_ready
  assert.equal(
    shouldEmitFreePreviewReady({
      nextStatus: 'failed',
      previousStatus: 'translating',
      silent: true,
    }),
    false
  );

  // Existing dismissal is preserved and never re-emits
  const resolved = resolveNextFreePreviewStatus({
    nextStatus: 'offer',
    previousStatus: 'dismissed',
  });
  assert.equal(resolved, 'dismissed');
  assert.equal(
    shouldEmitFreePreviewReady({
      nextStatus: resolved,
      previousStatus: 'dismissed',
      silent: false,
    }),
    false
  );
  assert.equal(
    resolveNextFreePreviewStatus({
      nextStatus: 'failed',
      previousStatus: 'dismissed',
    }),
    'dismissed'
  );
});

test('shouldTrackFreePreviewCheckoutShown stays false when hidden, translating, dismissed, or finishable now', () => {
  assert.equal(shouldTrackFreePreviewCheckoutShown(null, false), false);
  assert.equal(shouldTrackFreePreviewCheckoutShown(undefined, false), false);
  assert.equal(
    shouldTrackFreePreviewCheckoutShown({ status: 'translating' }, false),
    false
  );
  assert.equal(
    shouldTrackFreePreviewCheckoutShown({ status: 'dismissed' }, false),
    false
  );
  assert.equal(
    shouldTrackFreePreviewCheckoutShown({ status: 'offer' }, true),
    false
  );
  assert.equal(
    shouldTrackFreePreviewCheckoutShown({ status: 'offer' }, false),
    true
  );
  assert.equal(
    shouldTrackFreePreviewCheckoutShown({ status: 'failed' }, false),
    true
  );
});

test('shouldShowPreviewCutoffNudge activates only at/after cutoff for active unfinished previews', () => {
  const activePreview = {
    status: 'offer' as const,
    coveredSecs: 690,
    durationSecs: 990,
  };

  assert.equal(
    shouldShowPreviewCutoffNudge({ preview: null, currentTime: 700 }),
    false
  );
  assert.equal(
    shouldShowPreviewCutoffNudge({
      preview: activePreview,
      currentTime: 688.9,
    }),
    false
  );
  assert.equal(
    shouldShowPreviewCutoffNudge({ preview: activePreview, currentTime: 689 }),
    true
  );
  assert.equal(
    shouldShowPreviewCutoffNudge({ preview: activePreview, currentTime: 720 }),
    true
  );
  assert.equal(
    shouldShowPreviewCutoffNudge({
      preview: { ...activePreview, status: 'dismissed' },
      currentTime: 720,
    }),
    false
  );
  assert.equal(
    shouldShowPreviewCutoffNudge({
      preview: { ...activePreview, status: 'translating' },
      currentTime: 720,
    }),
    false
  );
  assert.equal(
    shouldShowPreviewCutoffNudge({
      preview: { ...activePreview, coveredSecs: 0 },
      currentTime: 10,
    }),
    false
  );
  assert.equal(
    shouldShowPreviewCutoffNudge({
      preview: { ...activePreview, durationSecs: 690 },
      currentTime: 690,
    }),
    false
  );
  assert.equal(
    shouldShowPreviewCutoffNudge({
      preview: activePreview,
      currentTime: Number.NaN,
    }),
    false
  );
});
