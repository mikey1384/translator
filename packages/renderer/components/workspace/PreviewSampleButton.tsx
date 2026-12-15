import { useEffect, useRef, useState } from 'react';
import { Play, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Button from '../Button';
import { useSubStore, useVideoStore } from '../../state';
import {
  useFreePreviewStore,
  type FreePreview,
} from '../../state/free-preview-store';
import { getNativePlayerInstance } from '../../native-player';
import { mountedSubtitleMatchesVideoSource } from '../../utils/subtitle-source-association';
import {
  playSample,
  sampleStart,
  SAMPLE_SECONDS,
} from '../../utils/previewSample';
import { trackHandoffEvent } from '../../ipc/system';

export default function PreviewSampleButton({
  preview,
}: {
  preview: FreePreview;
}) {
  const { t } = useTranslation();
  const path = useVideoStore(s => s.originalPath || s.path);
  const identity = useVideoStore(s => s.sourceAssetIdentity);
  const url = useVideoStore(s => s.url);
  const generation = useSubStore(s => s.documentGeneration);
  const start = useSubStore(s =>
    mountedSubtitleMatchesVideoSource(s, {
      sourceVideoPath: path,
      sourceVideoAssetIdentity: identity,
    }) &&
    (!s.targetLanguage || s.targetLanguage === preview.language)
      ? sampleStart(s.order, s.segments, preview.coveredSecs)
      : null
  );
  const playing = useFreePreviewStore(s => s.playingSample);
  const stop = useRef<(() => void) | null>(null);
  const [failed, setFailed] = useState(false);
  const [media, setMedia] = useState(getNativePlayerInstance);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const attach = () => setMedia(getNativePlayerInstance());
    window.addEventListener('native-player-ready', attach);
    attach();
    return () => window.removeEventListener('native-player-ready', attach);
  }, [url]);
  useEffect(() => {
    if (!media || !url) {
      setReady(false);
      return;
    }
    const check = () =>
      setReady(
        media.readyState >= 1 &&
          start !== null &&
          start + SAMPLE_SECONDS <= media.duration
      );
    const visibility = () => {
      if (document.hidden) stop.current?.();
    };
    document.addEventListener('visibilitychange', visibility);
    check();
    media.addEventListener('loadedmetadata', check);
    media.addEventListener('emptied', check);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      media.removeEventListener('loadedmetadata', check);
      media.removeEventListener('emptied', check);
      stop.current?.();
    };
  }, [media, url, start, generation, preview.key]);
  const eligible = ready && start !== null && !!url;
  useEffect(() => {
    if (eligible)
      void trackHandoffEvent('preview_sample_eligible').catch(() => {});
  }, [eligible]);
  if (!eligible) return null;
  const toggle = () => {
    if (stop.current) {
      stop.current();
      return;
    }
    if (!media || media !== getNativePlayerInstance() || start === null) return;
    setFailed(false);
    useFreePreviewStore.setState({ playingSample: true });
    const cancel = playSample(
      media,
      start,
      () =>
        getNativePlayerInstance() === media &&
        useVideoStore.getState().url === url,
      () => {
        void trackHandoffEvent('preview_sample_started').catch(() => {});
      },
      result => {
        stop.current = null;
        useFreePreviewStore.setState({ playingSample: false });
        if (result === 'complete')
          void trackHandoffEvent('preview_sample_watched').catch(() => {});
        if (result === 'failed') setFailed(true);
      }
    );
    if (useFreePreviewStore.getState().playingSample) stop.current = cancel;
  };
  return (
    <div>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        leftIcon={playing ? <Square size={14} /> : <Play size={14} />}
        onClick={toggle}
      >
        {playing ? t('freePreview.stopSample') : t('freePreview.playSample')}
      </Button>
      {failed ? (
        <div role="alert">{t('videoPlayer.mediaPlaybackError')}</div>
      ) : null}
    </div>
  );
}
