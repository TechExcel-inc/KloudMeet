import type { ReactNode } from 'react';
import { AudioLines, Check, Circle } from 'lucide-react';
import { useI18n } from './i18n';
import s from '@/styles/ReplayBrief.module.css';

/** A slide made entirely from the current passage, including for older AI Writes. */
export function ReplayBrief({
  title,
  speaker,
  excerpt,
  decision,
  todo,
  number,
  total,
  children,
}: {
  title: string;
  speaker?: string;
  excerpt?: string;
  decision?: string;
  todo?: string;
  number?: number;
  total?: number;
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
  const action = [decision, todo].find((text) => text && text !== topic && !detail?.includes(text));
  return (
    <div className={s.brief}>
      <div className={s.body}>
        <div className={s.meta}>
          <AudioLines aria-hidden="true" />
          {label && <strong>{label}</strong>}
          {number && total && total > 1 ? (
            <span>
              {String(number).padStart(2, '0')} / {String(total).padStart(2, '0')}
            </span>
          ) : null}
        </div>
        <h3>{topic || detail}</h3>
        {topic && detail && topic !== detail && <p key={detail}>{detail}</p>}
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
