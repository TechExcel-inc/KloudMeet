'use client';
import { useEffect, useState, useRef } from 'react';
import { DocShotMarks } from './DocShotMarks';
import { planLineMarks } from './writingMarks';
import type { SpecScene } from './specReview';

export function ReviewScene({
  scene,
  image,
  language,
  zh,
  loadVoice,
}: {
  scene: SpecScene;
  image: string;
  language: string;
  zh: boolean;
  loadVoice: (parts: string[]) => Promise<string[]>;
}) {
  const plan = planLineMarks({ section: 0, marks: scene.marks, ink: [] }, [0, 1, 2]);
  const [line, setLine] = useState<number | null>(null);
  const [duration, setDuration] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [missing, setMissing] = useState(false);
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const run = useRef(0);
  const speaking = useRef(false);
  const parts = [scene.observation, scene.change, scene.test];
  const cache = useRef<{ key: string; clips: string[] }>();
  function release() {
    run.current++;
    if (speaking.current) {
      speaking.current = false;
      window.speechSynthesis?.cancel();
    }
    const media = audio.current;
    if (media) {
      media.onended = null;
      media.onerror = null;
      media.pause();
      media.removeAttribute('src');
      media.load();
    }
  }
  function stop() {
    release();
    setPlaying(false);
    setLine(null);
    setDuration(0);
    setElapsed(0);
  }
  useEffect(() => {
    const halt = () => stop();
    window.addEventListener('simeet-stop-preview', halt);
    return () => {
      window.removeEventListener('simeet-stop-preview', halt);
      release();
    };
  }, []);
  useEffect(() => {
    stop();
  }, [scene.observation, scene.change, scene.test]);
  async function preview() {
    if (playing) {
      stop();
      return;
    }
    window.dispatchEvent(new Event('simeet-stop-preview'));
    const current = ++run.current;
    setPlaying(true);
    setMissing(false);
    const key = JSON.stringify([language, parts]);
    let clips = cache.current?.key === key ? cache.current.clips : undefined;
    if (!clips) {
      clips = await loadVoice(parts).catch(() => []);
      if (current !== run.current) return;
      if (clips?.length === 3) cache.current = { key, clips };
    }
    const fail = () => {
      if (run.current === current) {
        stop();
        setMissing(true);
      }
    };
    function speak(index: number) {
      if (run.current !== current) return;
      if (index === 3) {
        stop();
        return;
      }
      setLine(index);
      setElapsed(0);
      setDuration(0);
      const media = audio.current;
      if (media && clips?.[index]) {
        media.onended = () => speak(index + 1);
        media.onerror = fail;
        media.src = 'data:audio/wav;base64,' + clips[index];
        void media.play().catch(fail);
        return;
      }
      const synth = window.speechSynthesis;
      const voice = synth?.getVoices().find((v) => v.localService && v.lang.startsWith(language));
      if (!voice) return fail();
      const speech = new SpeechSynthesisUtterance(parts[index]);
      speech.voice = voice;
      speech.lang = voice.lang;
      speech.onend = () => speak(index + 1);
      speech.onerror = fail;
      speaking.current = true;
      synth.speak(speech);
    }
    speak(0);
  }
  return (
    <>
      <audio
        ref={audio}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => setElapsed(e.currentTarget.currentTime)}
      />
      <div style={{ position: 'relative', isolation: 'isolate' }}>
        <img src={'data:image/jpeg;base64,' + image} alt={scene.title} />
        {plan && (
          <DocShotMarks
            plan={plan}
            line={line ?? (playing ? -1 : 2)}
            paused={!playing}
            preview={!playing}
            clock={duration > 0 ? { audio, start: 0, end: duration } : undefined}
          />
        )}
      </div>
      <button type="button" onClick={() => void preview()}>
        {playing ? (zh ? '停止' : 'Stop') : zh ? '试听场景' : 'Preview scene'}
      </button>
      {playing && (
        <small role="status">
          {line === null
            ? zh
              ? '正在准备语音…'
              : 'Preparing narration…'
            : (zh ? ['现状', '预期', '验收测试'] : ['Observed', 'Expected', 'Acceptance test'])[
                line
              ] +
              (duration > 0 ? ' · ' + elapsed.toFixed(1) + ' / ' + duration.toFixed(1) + 's' : '')}
        </small>
      )}
      {missing && (
        <small role="alert">
          {zh ? '没有可用的本地语音。' : 'No local voice available for this language.'}
        </small>
      )}
    </>
  );
}
