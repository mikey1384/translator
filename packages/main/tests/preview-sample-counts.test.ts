import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isRendererHandoffFunnelEvent,
  PROVISIONAL_USAGE_EVENTS,
} from '../services/handoff-funnel.js';
import {
  nextSampleWeek,
  sampleMilestones,
  SAMPLE_EVENTS,
  SAMPLE_UI_EVENTS,
  type SampleWeek,
} from '../services/preview-sample-counts.js';

test('only UI milestones can originate in the renderer and all travel separately', () => {
  for (const event of SAMPLE_EVENTS) {
    assert.equal(
      isRendererHandoffFunnelEvent(event),
      SAMPLE_UI_EVENTS.some(s => s === event)
    );
    assert.ok(!PROVISIONAL_USAGE_EVENTS.has(event));
  }
  assert.equal(
    isRendererHandoffFunnelEvent('preview_sample_started/file.mp4'),
    false
  );
  assert.deepEqual(
    sampleMilestones('credit_checkout_completed', 'settings-credit-card'),
    []
  );
});
test('one anonymous count per milestone in the first seven days, with ordered purchase outcomes', () => {
  let week: SampleWeek = { opened: 100, seen: [] };
  const send = (event: string) => {
    const next = nextSampleWeek(week, event, 500);
    if (next) week = next;
    return !!next;
  };
  assert.equal(nextSampleWeek(undefined, 'preview_sample_eligible', 100), null);
  assert.ok(!send('preview_sample_started'));
  assert.ok(send('preview_sample_eligible'));
  assert.ok(!send('preview_sample_eligible'));
  assert.ok(!send('preview_sample_watched'));
  assert.ok(send('preview_sample_started'));
  assert.ok(send('preview_sample_watched'));
  assert.ok(!send('preview_sample_checkout'));
  assert.ok(send('preview_sample_card_clicked'));
  assert.ok(!send('preview_sample_paid'));
  assert.ok(!send('preview_sample_finished'));
  for (const event of [
    'credit_checkout_session_created',
    'credit_checkout_completed',
    'free_preview_completed',
  ] as const) {
    for (const step of sampleMilestones(event, 'free-preview-offer')) {
      assert.ok(send(step));
      assert.ok(!send(step));
    }
  }
  assert.equal(week.seen.length, 9);
  assert.equal(
    nextSampleWeek(week, 'preview_sample_player_clicked', 100 + 7 * 86400000),
    null
  );
});
