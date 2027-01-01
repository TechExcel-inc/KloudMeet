import { CheckCircle, FileText, ImageIcon, Monitor, Play, Route, UserRound } from 'lucide-react';
import { useI18n } from './i18n';
import { TopicIllustration } from './TopicIllustration';
import { CheckedReplayImage } from './CheckedReplayImage';
import { formatClock } from './notesReplay/captions';
import type { TopicPage } from './topicPage';
import type { TopicLook } from './playMotionSettings';
import type { Moment } from './themeVisuals';
import s from '@/styles/ThemePreviews.module.css';

const icons = { screen: Monitor, recap: CheckCircle, doc: FileText, shot: Monitor, step: Route, avatar: UserRound, art: ImageIcon, point: ImageIcon };

export function ThemePreviews({ items, page, look, language, start, duration, progress, seek, recordingKey, livePage, host, playAvatar, avatarActive }: {
  items: Moment[]; page?: TopicPage; look: TopicLook; language: string; start: number; duration: number;
  progress?: number; seek: (at: number) => void; recordingKey: string; livePage?: number;
  host: (node: HTMLDivElement | null) => void;
  playAvatar?: (at: number) => void; avatarActive?: boolean;
}) {
  const { t } = useI18n();
  const current = progress == null ? -1 : items.reduce((best, m, i) =>
    m.kind !== 'avatar' && m.at <= progress + .0001 ? i : best, -1);
  return <div className={s.grid} role="group" aria-label={t('replay.visuals.title')}>
    {items.map((m, i) => {
      const Icon = icons[m.kind];
      const time = formatClock(start + m.at * duration);
      const name = m.kind === 'doc' ? 'LiveDoc · ' + m.page : m.kind === 'recap' ? t('replay.motion.recap') : t('replay.visuals.' + (m.kind === 'screen' ? 'shot' : m.kind));
      const live = m.kind === 'doc' && m.page === livePage;
      const play = m.kind === 'avatar' ? playAvatar : undefined;
      const label = time + ' · ' + (play ? t('replay.smart.play', { name: m.text }) : name === m.text ? name : name + ' · ' + m.text);
      const caption = <span className={s.caption}><Icon size={13} aria-hidden /><span>{m.kind === 'avatar' ? m.text : name}</span><time>{time}</time></span>;
      const focus = m.kind === 'point' && (items.length === 2 || i > 0);
      const fallback = <span className={s.copy}>
        {(m.kind === 'step' || focus) && <b>{String(m.index + 1).padStart(2, '0')}</b>}
        <span>{m.text}</span></span>;
      return <div className={s.card} key={m.kind + i} data-current={i === current || (m.kind === 'avatar' && avatarActive) || undefined} data-kind={m.kind}>
        <button type="button" onClick={() => (play ?? seek)(m.at)} aria-label={label} title={label}>
          <span className={s.frame}>
            {m.kind === 'screen' ? <canvas width={m.frame.width} height={m.frame.height}
              ref={node => { node?.getContext('2d')?.drawImage(m.frame, 0, 0); }} /> : m.kind === 'shot' ? <CheckedReplayImage shot={m.shot} recordingKey={recordingKey}>{onError =>
              /* eslint-disable-next-line @next/next/no-img-element */
              <img src={m.shot.url} alt="" loading="lazy" onError={onError}
                onLoad={event => { event.currentTarget.dataset.topicCapture = 'ready'; }} />
            }</CheckedReplayImage> : m.kind === 'avatar' ?
              /* eslint-disable-next-line @next/next/no-img-element */
              <img src={m.url} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true; }} />
              : page && (m.kind === 'art' || (m.kind === 'point' && !focus)) ?
                <TopicIllustration page={page} language={language} look={look} active={m.index} /> : null}
            {fallback}
            {play && <span className={s.play} aria-hidden><Play size={13} fill="currentColor" /></span>}
          </span>
          {caption}
        </button>
        {live && <div className={s.live} ref={host} />}
      </div>;
    })}
  </div>;
}
