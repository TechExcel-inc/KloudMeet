'use client';

import { useI18n } from '@/lib/i18n';
import { Shuffle } from 'lucide-react';
import { AVATAR_PLACES, MOTION_LEVELS, TOPIC_LOOKS, setPlayMotionSettings, usePlayMotionSettings, useReducedMotion, type LookChoice } from '@/lib/playMotionSettings';
import { playSound } from '@/lib/playSounds';
import s from '@/styles/Replay.module.css';

/** AI Play's motion level, topic page look, digital avatar and sound effects, in the AI Write ⋯ menu's
 * Play group. The avatar row shows only for a write that has a portrait. */
export function PlayMotionMenu({ avatar: hasAvatar = false }: { avatar?: boolean }) {
  const { t } = useI18n();
  const { motion, sound, look, shuffle, avatar } = usePlayMotionSettings();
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
      <div className={s.motionRow} title={t('replay.look.hint')}>
        <label htmlFor="ai-play-look">{t('replay.look.label')}</label>
        <span className={s.lookControls}>
          <select id="ai-play-look" className={s.lookSelect} value={look} aria-description={t('replay.look.hint')}
            onChange={event => setPlayMotionSettings({ look: event.target.value as LookChoice })}>
            {(['auto', ...TOPIC_LOOKS] as const).map(option => (
              <option key={option} value={option}>{t(`replay.look.${option}`)}</option>
            ))}
          </select>
          <button type="button" className={s.lookShuffle} title={t('replay.look.shuffle')} aria-label={t('replay.look.shuffle')}
            onClick={() => setPlayMotionSettings({ look: 'auto', shuffle: shuffle + 1 })}>
            <Shuffle size={14} aria-hidden="true" />
          </button>
        </span>
      </div>
      {hasAvatar && <div className={s.motionRow} title={t('replay.avatar.hint')}>
        <span id="ai-play-avatar">{t('replay.avatar.label')}</span>
        <div className={s.motionSegments} role="radiogroup" aria-labelledby="ai-play-avatar"
          aria-description={t('replay.avatar.hint')}>
          {AVATAR_PLACES.map(place => (
            <button key={place} type="button" role="radio" aria-checked={avatar === place}
              onClick={() => setPlayMotionSettings({ avatar: place })}>
              {t(`replay.avatar.${place}`)}
            </button>
          ))}
        </div>
      </div>}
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
