import assert from 'node:assert/strict';
import test from 'node:test';
import type { SrtSegment } from '@shared-types/app';
import {
  groupTranscriptFragments,
  easeTranscriptTiming,
} from '../services/subtitle-processing/transcript-readability.js';

function cue(
  id: string,
  start: number,
  end: number,
  original: string
): SrtSegment {
  return {
    id,
    start,
    end,
    index: Number(id),
    original,
    words: [{ word: original, start: 0, end: end - start }],
  };
}
const same = new Map([
  ['1', 'a'],
  ['2', 'a'],
]);
const different = new Map([
  ['1', 'a'],
  ['2', 'b'],
]);
const absolute = (s: SrtSegment[]) =>
  s.flatMap(
    c =>
      c.words?.map(w => [
        w.word,
        Math.round((w.start + c.start) * 1000),
        Math.round((w.end + c.start) * 1000),
      ]) ?? []
  );

test('short turns stay separate across speaker changes, missing speakers and pauses', () => {
  const input = [cue('1', 0, 0.04, 'Yeah.'), cue('2', 0.04, 1.5, 'I agree.')];
  const saved = structuredClone(input);
  for (const sp of [different, new Map()])
    assert.deepEqual(groupTranscriptFragments(input, sp), saved);
  const merged = groupTranscriptFragments(input, same);
  assert.equal(merged[0].original, 'Yeah. I agree.');
  assert.deepEqual(merged[0].sourceCueIds, ['1', '2']);
  assert.deepEqual(absolute(merged), absolute(input));
  assert.deepEqual(input, saved);
  assert.equal(
    groupTranscriptFragments([input[0], cue('2', 1, 2, 'I agree.')], same)
      .length,
    2
  );
});

test('isolated ellipsis can join a contiguous cue without a speaker label', () => {
  const input = [cue('1', 0, 0.03, '...'), cue('2', 0.03, 2, 'again')];
  assert.equal(
    groupTranscriptFragments(input, new Map())[0].original,
    '... again'
  );
  assert.equal(groupTranscriptFragments(input, different).length, 2);
});

test('a split number and unit stay together in either direction at the word boundary', () => {
  for (const mid of [2, 5]) {
    const input = [
      {
        ...cue('1', 0, mid, 'We saw 3.9'),
        words: [
          { word: 'We saw', start: 0, end: 1 },
          { word: '3.9', start: mid - 0.4, end: mid },
        ],
      },
      {
        ...cue('2', mid, 7, 'million views.'),
        words: [
          { word: 'million', start: 0, end: 0.4 },
          { word: 'views.', start: 0.4, end: 7 - mid },
        ],
      },
    ];
    const result = groupTranscriptFragments(input, same);
    assert.equal(result.length, 2);
    assert.deepEqual(groupTranscriptFragments(input, new Map()), result);
    assert.ok(result.some(c => c.original.includes('3.9 million')));
    assert.equal(
      result.map(c => c.original).join(' '),
      'We saw 3.9 million views.'
    );
    assert.deepEqual(absolute(result), absolute(input));
    assert.equal(result[0].end, result[1].start);
    assert.deepEqual(groupTranscriptFragments(input, different), input);
  }
});

test('only borrow silence when a reading threshold can be reached, preserving absolute speech', () => {
  const input = [
    {
      ...cue('1', 0, 2, 'Hello.'),
      words: [{ word: 'Hello.', start: 0, end: 1.8 }],
    },
    cue('2', 2, 2.55, 'Yes.'),
  ];
  const changed = easeTranscriptTiming(input);
  assert.equal(changed[1].start, 1.85);
  assert.equal(changed[0].end, changed[1].start);
  assert.deepEqual(absolute(changed), absolute(input));
  assert.equal(input[1].start, 2);
  for (const prev of [
    cue('1', 0, 2, 'Hello.'),
    { ...input[0], words: [] },
    { ...input[0], end: 1.9 },
    { ...input[0], original: 'x'.repeat(40) },
  ])
    assert.equal(easeTranscriptTiming([prev, input[1]])[1].start, 2);
  assert.equal(
    easeTranscriptTiming([input[0], cue('2', 2, 2.04, 'Yes.')])[1].start,
    2
  );
});
