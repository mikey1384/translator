import assert from 'node:assert/strict';
import test from 'node:test';
import { displayCueText } from './display-cue-text.js';
import { buildSrt } from './index.js';

const cue = (
  index: number,
  start: number,
  end: number,
  original: string,
  translation: string
) => ({
  index,
  id: String(index),
  start,
  end,
  original,
  translation,
  words: [{ word: original, start: 0, end: end - start }],
});
const a = cue(1, 1, 1.04, 'Yeah.', '네.');
const b = cue(2, 1.04, 1.84, 'Perfect.', '완벽해요.');
test('a flash and its neighbour have one stable display without changing SRT', () => {
  const cues = [a, b],
    saved = structuredClone(cues);
  for (const i of [0, 1]) {
    assert.equal(displayCueText(cues, i, 'original'), '– Yeah.\n– Perfect.');
    assert.equal(displayCueText(cues, i, 'translation'), '– 네.\n– 완벽해요.');
    assert.equal(
      displayCueText(cues, i, 'dual'),
      '– Yeah.\n– Perfect.\n– 네.\n– 완벽해요.'
    );
  }
  assert.deepEqual(cues, saved);
  assert.match(
    buildSrt({ segments: cues, mode: 'translation' }),
    /1,040\n네\.\n\n2\n00:00:01,040/
  );
  assert.equal(displayCueText(cues, -1, 'original'), '');
});
test('leave gaps, overlaps, manual text, repeated replies and long turns alone', () => {
  for (const cues of [
    [a, { ...b, start: 1.05 }],
    [a, { ...b, start: 1.03 }],
    [{ ...a, words: [] }, b],
    [a, { ...b, end: 5 }],
    [a, { ...b, end: 1.2 }],
    [a, { ...b, translation: '하나\n둘' }],
    [a, b, cue(3, 1.6, 2, 'Other', '기타')],
    [cue(0, 0, 1, 'Yeah.', '네.'), a, b],
  ]) {
    cues.forEach((cue, i) =>
      assert.equal(displayCueText(cues, i, 'translation'), cue.translation)
    );
  }
});
