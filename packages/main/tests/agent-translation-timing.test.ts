import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
// @ts-expect-error The agent server is plain JavaScript.
import * as jobStore from '../../agent-server/src/job-store.mjs';
import { normalizeSubtitleSegments } from '../services/subtitle-processing/pipeline/finalize-pass.js';

const { IdempotencyConflictError, PersistentJobStore } = jobStore as any;

test("a finished job keeps the app's own end times and rejects outside edits", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'translator-timing-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new PersistentJobStore({ environment: 'production', root });
  t.after(() => store.close());
  const plan = store.putPlan({
    request: { source: { transcript_path: '/tmp/source.srt' } },
    plan: {
      source: { kind: 'transcript' },
      credit_usage: { total_stage5_credits: 0 },
      stages: [{ id: 'translation_app', label: 'Translate subtitles' }],
    },
  });
  const jobId = store.createJob({
    planHash: plan.plan_hash,
    idempotencyKey: 'translation-timing-test',
    request: {},
  }).job.job_id;
  const source = [
    { id: 'gap', start: 1, end: 3, source: 'Joined to the next cue.' },
    { id: 'overlap', start: 3.5, end: 7, source: 'Trimmed to the next cue.' },
    { id: 'short', start: 6, end: 7, source: 'Shown for three seconds.' },
    { id: 'long', start: 20, end: 24, source: 'A long pause follows.' },
    { id: 'last', start: 60, end: 61, source: 'Left alone.' },
  ];
  store.initializeTranslationSession(jobId, {
    segments: source,
    targetLanguage: 'Korean',
  });
  const fromApp = normalizeSubtitleSegments(
    source.map((cue, index) => ({
      id: cue.id,
      index: index + 1,
      start: cue.start,
      end: cue.end,
      original: cue.source,
      translation: `${cue.id} 번역`,
    }))
  );
  assert.deepEqual(
    fromApp.map(cue => cue.end),
    [3.5, 6, 9, 24, 61]
  );

  const rejects = (id: string, change: object) =>
    assert.throws(
      () =>
        store.synchronizeTranslationSession(
          jobId,
          fromApp.map(cue => (cue.id === id ? { ...cue, ...change } : cue))
        ),
      IdempotencyConflictError
    );
  rejects('gap', { end: 3.2 });
  rejects('gap', { end: 5 });
  rejects('gap', { end: undefined });
  rejects('gap', { start: 1.5 });
  rejects('gap', { original: 'Someone rewrote this.' });
  rejects('short', { end: 20 });
  rejects('long', { end: 60 });
  rejects('last', { end: 63 });
  assert.equal(store.getTranslationSession(jobId).segments[0].end, 3);

  store.synchronizeTranslationSession(jobId, fromApp);
  const saved = store.synchronizeTranslationSession(jobId, fromApp);
  assert.deepEqual(
    saved.segments.map((cue: any) => [cue.end, cue.end_ms, cue.translation]),
    [
      [3.5, 3500, 'gap 번역'],
      [6, 6000, 'overlap 번역'],
      [9, 9000, 'short 번역'],
      [24, 24000, 'long 번역'],
      [61, 61000, 'last 번역'],
    ]
  );
  assert.equal(
    store.initializeTranslationSession(jobId, {
      segments: source,
      targetLanguage: 'Korean',
    }).reused,
    true
  );
});
