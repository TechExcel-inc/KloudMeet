'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { authFetch, getKloudSessionBearer } from './kloudSession';
import { useI18n } from './i18n';
import { getInitials } from './getInitials';
import { FaceHint } from './PortraitFaceHint';
import { PortraitLibrary } from './PortraitLibrary';
import type { WritingAvatar } from './avatarMoments';
import type { TalkShare } from './talkShare';
import { avatarVoices, companyAvatarEndpoint, portraitLabel, portraitPerson, replayAvatarLibrary, type Portrait } from './portraits';
import { avatarPhotoFaces, usePortraitFace } from './portraitFace.client';
import s from '../styles/WritingAvatarPicker.module.css';

export type AvatarChoice = {
  avatars: WritingAvatar[];
  /** The one narrator of a write made before speakers had their own avatars; null once it is off */
  portraitRef: string | null;
};
const refOf = (item: Portrait) => item.id.split('_')[0];
// AI Writes have one narrator. Use the first assigned speaker when there is no separate narrator.
export function narrationAvatar(items: Portrait[], choice?: { avatars: AvatarChoice['avatars']; portraitRef?: string | null }) {
  const ref = choice?.avatars[0]?.ref ?? choice?.portraitRef;
  return items.find(item => refOf(item) === ref);
}
export function narrationVoices(item?: Portrait) {
  return item?.sex ? item.allowedVoices ?? avatarVoices[item.sex] : undefined;
}
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Whose avatar may appear in this AI Write (board 36b): one row per speaker, with a switch and the
 * avatar to use. When and where each appears is up to AI.
 */
export function WritingAvatarPicker({ recordingKey, speakers, value, onChange, onLibrary }: {
  recordingKey: string;
  speakers: readonly TalkShare[];
  value: AvatarChoice;
  onLibrary: (items: Portrait[]) => void;
  onChange: (value: AvatarChoice, defaultVoice?: string) => void;
}) {
  const { t } = useI18n();
  const token = getKloudSessionBearer();
  const [company, setCompany] = useState<{ id: number; name: string }>();
  const [items, setItems] = useState<Portrait[]>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  /** The library is open for this person, who needs an avatar */
  const [adding, setAdding] = useState<TalkShare | null>(null);
  const [managing, setManaging] = useState(false);
  const [saved] = useState(value.avatars);
  const [lastNarrator, setLastNarrator] = useState(value.portraitRef);
  const open = managing || !!adding;

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setFailed(false);
    authFetch(companyAvatarEndpoint + '?library=1&recording=' + encodeURIComponent(recordingKey), { signal: controller.signal })
      .then(async res => {
        if (!res.ok) throw new Error();
        const group = replayAvatarLibrary(await res.json());
        if (controller.signal.aborted) return;
        setCompany(group);
        setItems(group?.items ?? []);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [token, recordingKey, reload]);

  useEffect(() => { if (items) onLibrary(items); }, [items, onLibrary]);

  // Someone saved on this write whom the transcript no longer lists keeps a row, so they can be turned off.
  const people = useMemo(() => [...speakers, ...value.avatars.filter(item => !speakers.some(row => row.key === item.key))
    .map(({ key, name }) => ({ key, name, share: 0 }))], [speakers, value.avatars]);
  function choose(person: TalkShare, ref: string | null, library = items) {
    // Keep the first selected speaker as narrator when another speaker is added.
    const avatars = [...value.avatars];
    const index = avatars.findIndex(item => item.key === person.key);
    if (ref) {
      const entry = saved.find(item => item.key === person.key && item.ref === ref)
        ?? { key: person.key, name: person.name, ref };
      if (index < 0) avatars.push(entry);
      else avatars[index] = entry;
    } else if (index >= 0) avatars.splice(index, 1);
    const first = avatars[0]?.ref;
    onChange({ avatars, portraitRef: ref ? null : value.portraitRef },
      first && first !== value.avatars[0]?.ref ? library?.find(item => refOf(item) === first)?.defaultVoice : undefined);
  }

  async function closeLibrary() {
    const person = adding;
    setAdding(null);
    setManaging(false);
    const before = new Set((items ?? []).map(refOf));
    try {
      const res = await authFetch(companyAvatarEndpoint + '?library=1&recording=' + encodeURIComponent(recordingKey));
      if (!res.ok) throw new Error();
      const next = replayAvatarLibrary(await res.json())?.items ?? [];
      setItems(next);
      // The avatar just added for this person is the one they were missing.
      const made = person && (next.find(item => !before.has(refOf(item)) && same(portraitPerson(item), person.name))
        ?? next.find(item => !before.has(refOf(item))));
      if (person && made) choose(person, refOf(made), next);
    } catch {
      setFailed(true);
    }
  }

  if (!token) return null;
  const narrator = value.portraitRef ?? lastNarrator ?? (items?.[0] ? refOf(items[0]) : '');
  const shown = items?.find(item => refOf(item) === narrator);
  // One narrator for the whole write: kept where it was used, and where nobody was heard by name.
  const narrated = !!value.portraitRef || !!lastNarrator || !people.length;
  const narrate = (ref: string) => {
    if (!ref) return setManaging(true);
    setLastNarrator(ref);
    onChange({ avatars: [], portraitRef: ref }, items?.find(item => refOf(item) === ref)?.defaultVoice);
  };
  return (
    <section className={s.box} aria-labelledby="writing-avatars">
      <div className={s.head}>
        <h3 id="writing-avatars">{t('portraits.who')}</h3>
        {company && <button type="button" className={s.link} onClick={() => setManaging(true)}>{company.name} · {t('portraits.saved')}</button>}
      </div>
      <p>{t('portraits.who.hint')}</p>
      {failed ? <button type="button" className={s.link} onClick={() => setReload(n => n + 1)}>{t('portraits.retry')}</button>
        : !items ? <p role="status">{t('common.loading')}…</p>
        : !company ? <p>{t('portraits.noMeetingCompany')}</p>
        : <>
          {narrated && <div className={s.person}><div className={s.row}>
            <button type="button" role="switch" className={s.switch} aria-checked={!!value.portraitRef}
              aria-label={t('portraits.who.show', { name: t('replay.avatar.narrator') })}
              onClick={() => value.portraitRef ? onChange({ ...value, portraitRef: null }) : narrate(narrator)} />
            <Face item={shown} name={t('replay.avatar.narrator')} />
            <span className={s.name}><b>{t('replay.avatar.narrator')}</b><small>{t('portraits.who.narrator')}</small></span>
            {items.length > 0 && <span className={s.select}>
              <select aria-label={t('portraits.who.avatar', { name: t('replay.avatar.narrator') })} value={shown ? narrator : ''} onChange={event => narrate(event.target.value)}>
                {!shown && <option value="" disabled>{t('portraits.who.add')}</option>}
                {items.map(entry => <option key={entry.id} value={refOf(entry)}>{portraitLabel(entry)}</option>)}
              </select>
              <ChevronDown size={16} aria-hidden="true" />
            </span>}
          </div>
          {value.portraitRef && !shown && <p role="alert" className={s.note}>{t('portraits.missing')}</p>}</div>}
          {people.length ? people.map(person => <Row key={person.key} person={person} items={items}
            checked={saved.find(item => item.key === person.key)?.ref}
            chosen={value.avatars.find(item => item.key === person.key)}
            onChoose={ref => choose(person, ref)} onAdd={() => setAdding(person)}
            onStill={still => onChange({ ...value, avatars: value.avatars.map(({ still: _old, ...item }) =>
              item.key === person.key ? { ...item, ...(still ? { still } : {}) } : { ...item, ...(_old ? { still: _old } : {}) }) })} />) : null}
        </>}
      <p className={s.visible}>{t('portraits.who.visible')}</p>
      {open && company && createPortal(
        <PortraitLibrary accountId={company.id} recordingKey={recordingKey} token={token} person={adding?.name} onClose={() => void closeLibrary()} />,
        document.body)}
    </section>
  );
}

function Face({ item, name }: { item?: Portrait; name: string }) {
  return <span className={s.face} aria-hidden="true">{item ? <img src={item.url} alt="" /> : getInitials(name)}</span>;
}

function Row({ person, items, checked, chosen, onChoose, onAdd, onStill }: {
  person: TalkShare;
  items: readonly Portrait[];
  /** The avatar saved with the write: its lip sync was settled then, perhaps by "make it anyway" */
  checked?: string;
  chosen?: WritingAvatar;
  onChoose: (ref: string | null) => void;
  onAdd: () => void;
  onStill: (still: WritingAvatar['still']) => void;
}) {
  const { t } = useI18n();
  const own = items.filter(item => same(portraitPerson(item), person.name));
  const others = items.filter(item => !own.includes(item));
  // What the switch turns on: the person's own newest avatar. Nobody gets somebody else's by default.
  const [picked, setPicked] = useState('');
  const current = chosen?.ref ?? (picked || (own[0] ? refOf(own[0]) : ''));
  const item = items.find(entry => refOf(entry) === current);
  const verdict = usePortraitFace(chosen && item ? () => avatarPhotoFaces(item) : undefined, chosen && item ? item.id + (item.version ?? '') : undefined);
  useEffect(() => {
    if (!chosen || !verdict) return;
    const still = verdict === 'ok' ? undefined : verdict;
    if (chosen.still !== still && chosen.ref !== checked) onStill(still);
    // On every render: two photos judged at once would otherwise overwrite each other's answer.
  });
  const missing = chosen && !item;
  const share = person.share > 0 ? t('portraits.who.spoke', { percent: person.share < 0.01 ? '<1' : Math.round(person.share * 100) }) : '';
  return <div className={s.person}>
    <div className={s.row}>
      <button type="button" role="switch" className={s.switch} aria-checked={!!chosen} aria-label={t('portraits.who.show', { name: person.name })}
        onClick={() => {
          if (chosen) return onChoose(null);
          if (!item) return onAdd();
          setPicked(current);
          onChoose(current);
        }} />
      <Face item={item} name={person.name} />
      <span className={s.name}><b title={person.name}>{person.name}</b>{share && <small>{share}</small>}</span>
      {item || others.length ? <span className={s.select} data-empty={!item || undefined}>
        <select aria-label={t('portraits.who.avatar', { name: person.name })} value={item ? current : ''} onChange={event => {
          const ref = event.target.value;
          if (ref === '+') return onAdd();
          setPicked(ref);
          onChoose(ref);
        }}>
          {!item && <option value="" disabled>{t('portraits.who.add')}</option>}
          {own.map(entry => <option key={entry.id} value={refOf(entry)}>{entry.name}</option>)}
          {others.length > 0 && <optgroup label={t('portraits.who.others')}>
            {others.map(entry => <option key={entry.id} value={refOf(entry)}>{portraitLabel(entry)}</option>)}
          </optgroup>}
          <option value="+">{t('portraits.who.new')}</option>
        </select>
        <ChevronDown size={16} aria-hidden="true" />
      </span> : <button type="button" className={s.add} onClick={onAdd}>{t('portraits.who.add')}</button>}
    </div>
    {missing ? <p role="alert" className={s.note}>{t('portraits.missing')}</p>
      : chosen && <FaceHint use="pick" verdict={verdict} />}
  </div>;
}
