import { useRef, useState } from 'react';
import { ChevronDown, Copy, Plus, X } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import styles from './MeetingRoomPicker.module.css';

export type HostRoom = { id: number; name: string; roomId: string | null };

export function MeetingRoomPicker({ rooms, selected, onChange, onCopy, reload, failed }: {
  rooms: HostRoom[];
  selected: HostRoom[];
  onChange: (ids: number[]) => void;
  onCopy: (room: string) => void;
  reload: () => void;
  failed: boolean;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  const ids = selected.map(r => r.id);
  const open = (add: boolean) => {
    setAdding(add);
    setSearch('');
    reload();
    dialog.current?.showModal();
    dialog.current?.querySelector('input')?.focus();
  };
  const choices = rooms.filter(r => (!adding || !ids.includes(r.id)) &&
    [r.name, r.roomId].some(value => value?.toLowerCase().includes(search.trim().toLowerCase())));
  return (
    <div className={styles.bar}>
      {selected.map((room, i) => (
        <div className={styles.chip} key={room.id}>
          <button type="button" onClick={() => open(false)} aria-haspopup="dialog" title={t('rooms.switch')}>
            {!i && t('rooms.label')} <strong>{room.roomId || room.name}</strong>
            {room.id !== rooms[0].id && room.roomId && room.name}
            <ChevronDown size={14} />
          </button>
          {room.roomId && <button type="button" title={t('rooms.copy')} onClick={() => onCopy(room.roomId!)}>
            <Copy size={13} />
          </button>}
          {ids.length > 1 && <button type="button" title={t('rooms.remove')} onClick={() => onChange(ids.filter(id => id !== room.id))}>
            <X size={14} />
          </button>}
        </div>
      ))}
      {ids.length < 100 && <button type="button" className={styles.add} aria-haspopup="dialog" onClick={() => open(true)}>
        <Plus size={14} />{t('rooms.add')}
      </button>}
      <dialog ref={dialog} className={styles.dialog} aria-labelledby="room-picker-title">
        <header>
          <strong id="room-picker-title">{t(adding ? 'rooms.add' : 'rooms.switch')}</strong>
          <button type="button" title={t('rooms.close')} onClick={() => dialog.current?.close()}><X size={18} /></button>
        </header>
        <p>{t('rooms.hint')}</p>
        <input type="search" placeholder={t('rooms.search')} aria-label={t('rooms.search')} value={search} onChange={e => setSearch(e.target.value)} />
        {failed ? <p role="alert">{t('rooms.error')}</p> : !choices.length && <p>{t('rooms.none')}</p>}
        {choices.map(r => (
          <button key={r.id} type="button" className={styles.row} onClick={() => {
            onChange(adding ? [...ids, r.id] : [r.id]);
            dialog.current?.close();
          }}>
            <span>{r.name}{r.id === rooms[0].id && ' · ' + t('rooms.you')}</span>
            <strong>{r.roomId}</strong>
          </button>
        ))}
      </dialog>
    </div>
  );
}
