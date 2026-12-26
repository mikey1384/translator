import assert from 'node:assert/strict';
import test from 'node:test';

import { describeDownloadFailure } from '../services/url-processor/failure-diagnostics.js';

const URL_UNDER_TEST = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5';

test('keeps the yt-dlp reason and drops the command, link and video id', () => {
  const result = describeDownloadFailure(
    {
      message: `Command failed with exit code 1: /Users/someone/bin/yt-dlp ${URL_UNDER_TEST}`,
      command: `/Users/someone/bin/yt-dlp ${URL_UNDER_TEST}`,
      exitCode: 1,
      all: [
        "[debug] Command-line config: ['--cookies', '/Users/someone/c.txt']",
        '[youtube] dQw4w9WgXcQ: Downloading webpage',
        `ERROR: [youtube] dQw4w9WgXcQ: Some new failure; see ${URL_UNDER_TEST}`,
      ].join('\n'),
    },
    URL_UNDER_TEST
  );

  assert.equal(result.site, 'www.youtube.com');
  assert.equal(result.exitCode, 1);
  assert.equal(
    result.reason,
    'ERROR: [youtube] <id>: Some new failure; see <url>'
  );
  assert.doesNotMatch(JSON.stringify(result), /dQw4w9WgXcQ|someone|cookies/);
});

test('redacts paths, quoted titles, emails and tokens', () => {
  const { reason } = describeDownloadFailure(
    {
      command: 'yt-dlp',
      all: [
        'ERROR: unable to open for writing: /Users/some one/My Video.mp4',
        `ERROR: "My private title" for me@example.com sig ${'a1'.repeat(20)}`,
      ].join('\n'),
    },
    URL_UNDER_TEST
  );

  assert.equal(
    reason,
    'ERROR: unable to open for writing: <path> | ERROR: <text> for <email> sig <token>'
  );
});

test('a process error without a reason line never exposes its command', () => {
  const result = describeDownloadFailure(
    {
      message: `Command timed out: yt-dlp ${URL_UNDER_TEST}`,
      command: `yt-dlp ${URL_UNDER_TEST}`,
      timedOut: true,
      code: 'ETIMEDOUT',
    },
    URL_UNDER_TEST
  );

  assert.equal(result.reason, null);
  assert.equal(result.timedOut, true);
  assert.equal(result.systemCode, 'ETIMEDOUT');
});

test('uses the message of our own errors, and tolerates a bad link', () => {
  const result = describeDownloadFailure(
    new Error('Downloaded file is empty: C:\\Users\\someone\\video.mp4'),
    'not a link'
  );

  assert.equal(result.reason, 'Downloaded file is empty: <path>');
  assert.equal(result.site, null);
});
