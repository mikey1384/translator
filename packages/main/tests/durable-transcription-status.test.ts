import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readTranscriptionStatusWithRetry,
  shouldDetachDurableTranscriptionForTransientError,
} from '../services/stage5-client-retry.js';
import { runScribeWithRetries } from '../services/subtitle-processing/pipeline/scribe-runner.js';

test('a proxy failure and a lost socket retry only the status read', async () => {
  let reads = 0;
  let submissions = 0;
  const waits: number[] = [];
  const completed = { status: 200, data: { status: 'completed' } };
  const response = await runScribeWithRetries({
    label: 'durable',
    run: async () => {
      submissions++;
      return readTranscriptionStatusWithRetry({
        read: async () => {
          if (++reads === 1) return { status: 503 };
          if (reads === 2)
            throw Object.assign(new Error(), { code: 'ECONNRESET' });
          return completed;
        },
        wait: async ms => {
          waits.push(ms);
        },
      });
    },
    sleep: async () => assert.fail('must not resubmit the transcription'),
  });
  assert.equal(response, completed);
  assert.equal(submissions, 1);
  assert.equal(reads, 3);
  assert.deepEqual(waits, [1000, 2000]);
});

test('an outage with no error body retains its HTTP status for reconnection', async () => {
  let reads = 0;
  await assert.rejects(
    readTranscriptionStatusWithRetry({
      read: async () => {
        reads++;
        return { status: 502 };
      },
      wait: async () => {},
    }),
    (error: any) =>
      error.status === 502 &&
      shouldDetachDurableTranscriptionForTransientError(error)
  );
  assert.equal(reads, 3);
});

test('rate limits respect Retry-After and long delays defer to manual recovery', async () => {
  for (const [header, expected] of [
    ['5', [5000]],
    ['90', []],
  ] as const) {
    const waits: number[] = [];
    let reads = 0;
    const request = readTranscriptionStatusWithRetry({
      read: async () =>
        ++reads === 1
          ? { status: 429, headers: { 'retry-after': header } }
          : { status: 200 },
      wait: async ms => {
        waits.push(ms);
      },
    });
    if (expected.length) assert.equal((await request).status, 200);
    else await assert.rejects(request, { status: 429 });
    assert.deepEqual(waits, expected);
    assert.equal(reads, expected.length + 1);
  }
});

test('terminal jobs, access, credit, version and missing-job responses are not polled again', async () => {
  for (const status of [200, 401, 402, 403, 404, 426]) {
    const response = {
      status,
      data: { status: 'failed', error: 'Provider timeout' },
    };
    assert.equal(
      await readTranscriptionStatusWithRetry({
        read: async () => response,
        wait: async () => assert.fail('unexpected retry'),
      }),
      response
    );
  }
  for (const cause of [
    new Error('insufficient-credits'),
    Object.assign(new Error('network'), { status: 403 }),
  ]) {
    await assert.rejects(
      readTranscriptionStatusWithRetry({
        read: async () => {
          throw cause;
        },
        wait: async () => assert.fail('unexpected retry'),
      }),
      error => error === cause
    );
  }
});

test('cancelling during backoff prevents another status read', async () => {
  const controller = new AbortController();
  let reads = 0;
  await assert.rejects(
    readTranscriptionStatusWithRetry({
      signal: controller.signal,
      read: async () => {
        reads++;
        return { status: 503 };
      },
      wait: async (_, signal) => {
        assert.equal(signal, controller.signal);
        controller.abort();
      },
    }),
    { name: 'AbortError' }
  );
  assert.equal(reads, 1);
});

test('a terminal provider timeout never resubmits the paid operation', async () => {
  const terminal = Object.assign(new Error('Provider timeout'), {
    code: 'DURABLE_TRANSCRIPTION_FAILED',
  });
  let attempts = 0;
  await assert.rejects(
    runScribeWithRetries({
      run: async () => {
        attempts++;
        throw terminal;
      },
      label: 'durable',
      sleep: async () => assert.fail('terminal job entered retry loop'),
    }),
    error => error === terminal
  );
  assert.equal(attempts, 1);
});
