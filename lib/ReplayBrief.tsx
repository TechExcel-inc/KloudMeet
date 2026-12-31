import type { ReactNode } from 'react';
import { Check, Circle } from 'lucide-react';
import { useI18n } from './i18n';
import s from '@/styles/ReplayBrief.module.css';

/** A slide made entirely from the current passage, including for older AI Writes. */
export function ReplayBrief({
  title,
  speaker,
  excerpt,
  highlight,
  decision,
  todo,
  children,
}: {
  title: string;
  speaker?: string;
  excerpt?: string;
  highlight?: string;
  decision?: string;
  todo?: string;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const label = speaker?.trim();
  const topic = title
    .trim()
    .replace(/^([^：:]+)[：:]\s*(.+)$/, (all, name, text) =>
      label && name.trim() === label ? text : all,
    );
  const detail = excerpt?.trim();
  const phrase = highlight?.trim();
  const at = phrase && detail ? detail.indexOf(phrase) : -1;
  const action = [decision, todo].find((text) => text && text !== topic && !detail?.includes(text));
  return (
    <div className={s.brief}>
      <div className={s.body}>
        <h3>{topic || detail}</h3>
        {topic && detail && topic !== detail && <p key={detail}>
          {phrase && at >= 0 ? <>
            {detail.slice(0, at)}<mark key={at}>{phrase}</mark>{detail.slice(at + phrase.length)}
          </> : detail}
        </p>}
        {action && (
          <div className={s.point} data-todo={action === todo || undefined}>
            {action === todo ? (
              <Circle aria-label={t('replay.motion.todo')} />
            ) : (
              <Check aria-label={t('replay.motion.decision')} />
            )}
            <span>{action}</span>
          </div>
        )}
      </div>
      {children}
    </div>
  );
}
