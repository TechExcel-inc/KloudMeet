'use client';

import { useI18n } from '@/lib/i18n';
import { Lock, Shuffle } from 'lucide-react';
import { AVATAR_PLACES, MOTION_LEVELS, TOPIC_LOOKS, pickLook, setPlayMotionSettings, type CompanyPlayLook, usePlayMotionSettings, useReducedMotion, type LookChoice } from '@/lib/playMotionSettings';
import { playSound } from '@/lib/playSounds';
import s from '@/styles/Replay.module.css';

/** AI Play's motion level, topic page look, digital avatar and sound effects, in the AI Write ⋯ menu's
 * Play group. The avatar row shows only for a write that has a portrait. A company look (board 25)
 * is the first choice in the style list; when the company locks it, only the style is fixed. */
export function PlayMotionMenu({ avatar: hasAvatar = false, company = null }: { avatar?: boolean; company?: CompanyPlayLook | null }) {
  const { t } = useI18n();
  const settings = usePlayMotionSettings();
  const { motion, sound, look, shuffle, avatar } = settings;
  const reduced = useReducedMotion();
  const chosen = pickLook(settings, company);
  const locked = !!company?.locked;
  const companyName = company && t(`replay.look.${company.look}`);
  // Locked to a fixed look there is nothing to try; locked to Auto, "Try another" still moves Auto along.
  const canShuffle = !locked || company?.look === 'auto';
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
          {locked && <Lock className={s.lookLock} size={12} aria-hidden="true" />}
          <select id="ai-play-look" className={s.lookSelect} value={chosen.fromCompany ? 'company' : look} disabled={locked}
            data-locked={locked ? '' : undefined} aria-description={t(locked ? 'replay.look.locked' : 'replay.look.hint')}
            onChange={event => setPlayMotionSettings(event.target.value === 'company'
              ? { ownLook: false } : { look: event.target.value as LookChoice, ownLook: true })}>
            {company && <option value="company">{locked ? companyName : t('replay.look.companyOption', { look: companyName ?? '' })}</option>}
            {!locked && (['auto', ...TOPIC_LOOKS] as const).map(option => (
              <option key={option} value={option}>{t(`replay.look.${option}`)}</option>
            ))}
          </select>
          <button type="button" className={s.lookShuffle} title={t('replay.look.shuffle')} aria-label={t('replay.look.shuffle')}
            disabled={!canShuffle}
            onClick={() => setPlayMotionSettings(chosen.fromCompany && company?.look === 'auto'
              ? { shuffle: shuffle + 1 } : { look: 'auto', shuffle: shuffle + 1, ownLook: true })}>
            <Shuffle size={14} aria-hidden="true" />
          </button>
        </span>
      </div>
      {locked && <p className={s.lookNote}>{t('replay.look.locked')}</p>}
      {company && !locked && !chosen.fromCompany && <p className={s.lookNote}>
        {t('replay.look.ownNote', { look: companyName ?? '' })} · <button type="button" className={s.lookNoteLink}
          onClick={() => setPlayMotionSettings({ ownLook: false })}>{t('replay.look.useCompany')}</button>
      </p>}
      {hasAvatar && <div className={s.motionRow} title={t('replay.avatar.hint')}>
        <span id="ai-play-avatar">{t('replay.avatar.label')}</span>
        <div className={s.motionSegments} role="radiogroup" aria-labelledby="ai-play-avatar"
          aria-description={t('replay.avatar.hint')}>
          {AVATAR_PLACES.map(place => (
            <button key={place} type="button" role="radio" aria-checked={avatar === place}
              onClick={() => setPlayMotionSettings({ avatar: place, ownAvatar: true })}>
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
