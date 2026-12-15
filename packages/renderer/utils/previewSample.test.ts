import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleStart, playSample } from './previewSample.js';
const cue = {
  id: 'a',
  index: 1,
  start: 4,
  end: 6,
  original: 'Hello',
  translation: '안녕',
};
test('start at translated speech and skip empty or too-short previews', () => {
  const segments = {
    a: cue,
    p: { ...cue, start: 0, translation: '...' },
    b: { ...cue, translation: '' },
  };
  assert.equal(sampleStart(['p', 'b', 'a'], segments, 24), 4);
  assert.equal(sampleStart(['a'], segments, 23.9), null);
  assert.equal(sampleStart(['p', 'b'], segments, 60), null);
  assert.equal(sampleStart(['a'], segments, Infinity), null);
});
function run(reject = false) {
  const calls: string[] = [];
  const media = Object.assign(new EventTarget(), {
    src: 'one',
    currentTime: 40,
    paused: true,
    seeking: false,
    pause() {
      this.paused = true;
    },
    async play() {
      if (reject) throw new Error('NotAllowed');
      this.paused = false;
    },
  });
  const cancel = playSample(
    media as unknown as HTMLMediaElement,
    4,
    () => true,
    () => calls.push('start'),
    result => calls.push(result)
  );
  const emit = (event: string) => media.dispatchEvent(new Event(event));
  return { calls, media, emit, cancel };
}
test('one completion after twenty seconds of media time with restoration', () => {
  const { calls, media, emit, cancel } = run();
  assert.equal(media.currentTime, 4);
  emit('seeking');
  emit('playing');
  emit('playing');
  media.currentTime = 23.99;
  emit('timeupdate');
  assert.deepEqual(calls, ['start']);
  media.currentTime = 24;
  emit('timeupdate');
  cancel();
  assert.deepEqual(calls, ['start', 'complete']);
  assert.equal(media.currentTime, 40);
  assert.ok(media.paused);
});
test('stop, user seek, source switch and playback rejection do not count as watching', async () => {
  const a = run();
  a.emit('playing');
  a.cancel();
  assert.equal(a.media.currentTime, 40);
  assert.deepEqual(a.calls, ['start', 'stopped']);
  const b = run();
  b.emit('playing');
  b.media.currentTime = 30;
  b.media.seeking = true;
  b.emit('timeupdate');
  b.emit('seeking');
  assert.equal(b.media.currentTime, 30);
  assert.deepEqual(b.calls, ['start', 'detached']);
  const c = run();
  c.media.src = 'new';
  c.media.currentTime = 0;
  c.emit('emptied');
  assert.equal(c.media.currentTime, 0);
  assert.deepEqual(c.calls, ['detached']);
  const d = run(true);
  await Promise.resolve();
  assert.deepEqual(d.calls, ['failed']);
  assert.equal(d.media.currentTime, 40);
});
