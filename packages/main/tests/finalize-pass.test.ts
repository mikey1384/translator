import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mergeZeroDurationSubtitleSegments,
  normalizeSubtitleSegments,
} from '../services/subtitle-processing/pipeline/finalize-pass.js';

test('final subtitle normalization merges duplicate-start zero-duration cues without losing text', () => {
  const normalized = normalizeSubtitleSegments([
    {
      id: 'first',
      index: 1,
      start: 10,
      end: 12,
      original: 'First fragment.',
      translation: '',
    },
    {
      id: 'second',
      index: 2,
      start: 10,
      end: 12.5,
      original: 'Second fragment.',
      translation: '',
    },
    {
      id: 'survivor',
      index: 3,
      start: 10,
      end: 14,
      original: 'Final fragment.',
      translation: '',
    },
  ]);

  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].id, 'survivor');
  assert.equal(
    normalized[0].original,
    'First fragment. Second fragment. Final fragment.'
  );
  assert.ok(normalized.every(segment => segment.end > segment.start));
});

test('zero-duration cleanup appends a trailing degenerate cue to its valid predecessor', () => {
  const merged = mergeZeroDurationSubtitleSegments([
    {
      id: 'valid',
      index: 1,
      start: 0,
      end: 2,
      original: 'Valid cue.',
      translation: '번역.',
    },
    {
      id: 'trailing',
      index: 2,
      start: 2,
      end: 2,
      original: 'Trailing fragment.',
      translation: '후행.',
    },
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].original, 'Valid cue. Trailing fragment.');
  assert.equal(merged[0].translation, '번역. 후행.');
  assert.deepEqual(merged[0].words, []);
});

const shortLastCue = {
  id: 'closing',
  index: 1,
  start: 5.1,
  end: 5.92,
  original: "I'm a proud American.",
  translation: '미국인임을 자랑스럽게 생각합니다.',
};

test('a six-second recording stays within the media through transcription and translation', () => {
  const source = [
    {
      ...shortLastCue,
      id: 'name',
      start: 0,
      end: 1.4,
      original: 'My name is Jensen Huang.',
    },
    {
      ...shortLastCue,
      id: 'title',
      start: 2.3,
      end: 4.3,
      original: 'I am chief executive officer of NVIDIA.',
    },
    shortLastCue,
  ];
  const transcribed = normalizeSubtitleSegments(source, 6);
  assert.deepEqual(
    transcribed.map(({ start, end }) => [start, end]),
    [
      [0, 2.3],
      [2.3, 5.1],
      [5.1, 6],
    ]
  );
  // The separate translation pass has only the subtitles, not the video.
  assert.deepEqual(normalizeSubtitleSegments(transcribed), transcribed);
  assert.equal(shortLastCue.end, 5.92);
});

test('the last cue uses only confirmed time, including at the end of a preview', () => {
  const lastEnd = (limit?: number) =>
    normalizeSubtitleSegments([shortLastCue], limit)[0].end;
  assert.equal(lastEnd(15), 8.1);
  assert.equal(lastEnd(6.25), 6.25);
  assert.equal(lastEnd(), 5.92);
  assert.equal(lastEnd(NaN), 5.92);
  assert.equal(lastEnd(Infinity), 5.92);
  assert.equal(lastEnd(0), 5.92);
  assert.equal(
    normalizeSubtitleSegments([{ ...shortLastCue, end: 6.01 }], 6)[0].end,
    6
  );
  assert.equal(
    normalizeSubtitleSegments([{ ...shortLastCue, end: 9 }], 15)[0].end,
    9
  );
});
