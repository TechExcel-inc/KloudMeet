'use client';

import { useI18n } from '@/lib/i18n';
import { MOTION_LEVELS, setPlayMotionSettings, usePlayMotionSettings, useReducedMotion } from '@/lib/playMotionSettings';
import { playSound } from '@/lib/playSounds';
import s from '@/styles/Replay.module.css';

/** AI Play's motion level and sound effects, in the AI Write ⋯ menu's Play group. */
export function PlayMotionMenu() {
  const { t } = useI18n();
  const { motion, sound } = usePlayMotionSettings();
  const reduced = useReducedMotion();
  return (
    <div className={s.motionMenu}>
      <div className={s.motionRow} title={t('replay.motion.levelHint')}>
        <span id="ai-play-motion">{t('replay.motion.level')}</span>
        <div className={s.motionSegments} role="radiogroup" aria-labelledby="ai-play-motion"
          aria-description={t('replay.motion.levelHint')}>
          {MOTION_LEVELS.map(level => (
            <button key={level} type="button" role="radio" aria-checked={motion === level}
              data-reduced={reduced && level === 'standard' ? '' : undefined}
              onClick={() => setPlayMotionSettings({ motion: level })}>
              {t(`replay.motion.${level}`)}
            </button>
          ))}
        </div>
      </div>
      <div className={s.motionRow} title={t('replay.motion.soundHint')}>
        <span id="ai-play-sound">{t('replay.motion.sound')}</span>
        <button type="button" role="switch" className={s.motionSwitch} aria-checked={sound}
          aria-labelledby="ai-play-sound" aria-description={t('replay.motion.soundHint')}
          onClick={() => {
            setPlayMotionSettings({ sound: !sound });
            // A click is the gesture browsers need before sound; it also lets the person hear it.
            if (!sound) playSound('tick');
          }}>
          <i />
        </button>
      </div>
    </div>
  );
}
