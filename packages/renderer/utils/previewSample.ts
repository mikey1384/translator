import type { SrtSegment } from '@shared-types/app';

export const SAMPLE_SECONDS = 20;

// Never play beyond the translated portion or start in a silent introduction.
export function sampleStart(
  order: string[],
  segments: Record<string, SrtSegment>,
  covered: number
): number | null {
  if (!Number.isFinite(covered)) return null;
  for (const id of order) {
    const cue = segments[id];
    if (
      !cue ||
      !(cue.start >= 0 && cue.end > cue.start) ||
      !/[\p{L}\p{N}]/u.test(cue.translation ?? '')
    )
      continue;
    return cue.start + SAMPLE_SECONDS <= covered ? cue.start : null;
  }
  return null;
}

type Result = 'complete' | 'stopped' | 'failed' | 'detached';

// Keep the user's preferences and document intact. A deliberate seek hands
// control back to the viewer instead of forcing a jump to the old position.
export function playSample(
  media: HTMLMediaElement,
  start: number,
  isCurrent: () => boolean,
  onPlaying: () => void,
  onFinish: (result: Result) => void
) {
  const original = media.currentTime;
  const wasPlaying = !media.paused;
  const src = media.src;
  const end = start + SAMPLE_SECONDS;
  let done = false,
    started = false;
  const events = new AbortController();
  let timer: ReturnType<typeof setInterval> | undefined;
  const current = () => isCurrent() && media.src === src;
  const finish = (result: Result) => {
    if (done) return;
    done = true;
    events.abort();
    clearInterval(timer);
    if (current() && result !== 'detached') {
      media.pause();
      try {
        media.currentTime = original;
      } catch {
        result = 'failed';
      }
      if (wasPlaying && result === 'complete')
        void media.play().catch(() => {});
    }
    onFinish(result);
  };
  const listen = (name: string, handler: () => void) =>
    media.addEventListener(name, handler, { signal: events.signal });
  const tick = () => {
    if (!current()) return finish('detached');
    if (
      !started &&
      !media.paused &&
      !media.seeking &&
      media.readyState >= 3 &&
      media.currentTime > start
    )
      markStarted();
    if (!media.seeking && started && media.currentTime >= end)
      finish('complete');
  };
  const markStarted = () => {
    if (!current()) return finish('detached');
    if (!started) {
      started = true;
      onPlaying();
    }
  };
  listen('playing', markStarted);
  listen('seeking', () => {
    if (started || Math.abs(media.currentTime - start) > 0.15)
      finish('detached');
  });
  listen('pause', () => {
    if (media.paused)
      finish(started && media.currentTime >= end ? 'complete' : 'stopped');
  });
  listen('emptied', () => finish('detached'));
  listen('error', () => finish('failed'));
  listen('timeupdate', tick);
  try {
    media.currentTime = start;
    timer = setInterval(tick, 40);
    void media.play().catch(() => finish('failed'));
  } catch {
    finish('failed');
  }
  return () => finish('stopped');
}
