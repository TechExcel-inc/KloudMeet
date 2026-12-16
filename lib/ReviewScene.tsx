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
}: {
  scene: SpecScene;
  image: string;
  language: string;
  zh: boolean;
}) {
  const plan = planLineMarks({ section: 0, marks: scene.marks, ink: [] }, [0, 1, 2]);
  const [line, setLine] = useState<number | null>(null);
  const turn = useRef(0);
  const [missing, setMissing] = useState(false);
  const [playing, setPlaying] = useState(false);
  function stop() {
    if (turn.current) {
      turn.current = 0;
      window.speechSynthesis?.cancel();
    }
    setPlaying(false);
    setLine(null);
  }
  useEffect(() => {
    return () => {
      if (turn.current) {
        turn.current = 0;
        window.speechSynthesis?.cancel();
      }
    };
  }, []);
  function preview() {
    if (playing) {
      stop();
      return;
    }
    const synth = window.speechSynthesis;
    const voice = synth?.getVoices().find((v) => v.localService && v.lang.startsWith(language));
    if (!voice) {
      setMissing(true);
      return;
    }
    const current = (turn.current = Date.now());
    setPlaying(true);
    setMissing(false);
    function speak(index: number) {
      if (turn.current !== current) return;
      if (index === 3) {
        stop();
        return;
      }
      const speech = new SpeechSynthesisUtterance(
        [scene.observation, scene.change, scene.test][index],
      );
      speech.voice = voice!;
      speech.onstart = () => setLine(index);
      speech.onend = () => speak(index + 1);
      speech.onerror = () => {
        if (turn.current === current) {
          stop();
          setMissing(true);
        }
      };
      synth.speak(speech);
    }
    speak(0);
  }
  return (
    <>
      <div style={{ position: 'relative', isolation: 'isolate' }}>
        <img src={'data:image/jpeg;base64,' + image} alt={scene.title} />
        {plan && <DocShotMarks plan={plan} line={line ?? 2} paused={!playing} preview={!playing} />}
      </div>
      <button onClick={preview}>
        {playing ? (zh ? '停止' : 'Stop') : zh ? '试听场景' : 'Preview scene'}
      </button>
      {missing && (
        <small>{zh ? '没有可用的本地语音。' : 'No local voice available for this language.'}</small>
      )}
    </>
  );
}
