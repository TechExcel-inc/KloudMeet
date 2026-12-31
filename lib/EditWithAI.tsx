'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, ArrowUp, Check, ChevronDown, ChevronRight, ChevronUp, Mic, Pause, Play, X } from 'lucide-react';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import { formatClock } from '@/lib/notesReplay/captions';
import type { ListedCorrection, ProposedChange, TalkMessage, TalkQuote, TalkReply, WritePlan } from '@/lib/editTalk';
import { TALK_HISTORY_LIMIT, TALK_MESSAGE_LIMIT } from '@/lib/editTalk';
import type { ShownName } from '@/lib/meetingCorrections';
import { WRITING_DESCRIPTION_LIMIT, WRITING_NAME_LIMIT, writingLengthLabel, type ReplayWriting, type WritingSuggestion } from '@/lib/replayWriting';
import { joinSpoken, useVoiceInput } from '@/lib/useVoiceInput';
import s from '@/styles/EditWithAI.module.css';

/*
 * Board 35: Edit is a conversation. People say what the AI got wrong; the AI finds every place, shows what
 * will change, and corrects all AI Writes of the meeting once they confirm.
 */

type Result = { id: string; status: 'done' | 'failed'; places: number };
type Settled = {
  writings: ReplayWriting[]; corrections: ListedCorrection[]; names: ShownName[]; results: Result[];
  meetingTitle?: string | null; added?: string[]; replaced?: string[];
};
/** What takes a change back: the corrections it added, and the earlier ones they replaced. */
type Undo = { ids: string[]; restore: string[] };
type Stale = { id: string; kind: 'pdf' | 'markdown' };
/** What stands in the conversation. `open` items still wait for an answer. */
type Entry = { key: number } & (
  | { kind: 'me'; text: string; line?: number }
  | { kind: 'ai'; text: string; note?: string }
  | { kind: 'changes'; reply: string; changes: ProposedChange[]; writes: string[]; open: boolean }
  | { kind: 'options'; reply: string; options: TalkQuote[]; people?: boolean; open: boolean }
  | { kind: 'rename'; from: string; to: string; open: boolean }
  | { kind: 'handoff'; reply: string; to: 'improve' | 'voice'; request: string; open: boolean }
  | { kind: 'working'; writes: string[] }
  | { kind: 'done'; names: string[]; writes: number; stale: Stale[]; undo?: Undo; open: boolean }
  | { kind: 'renamed'; from: string; to: string; open: boolean }
  | { kind: 'failed'; ids: string[]; correct: number; names: string[]; undo?: Undo; open: boolean }
  | { kind: 'plan'; reply: string; from: WritePlan; to: WritePlan; open: boolean }
  | { kind: 'planned'; from: WritePlan; open: boolean }
  | { kind: 'manual'; reason?: string; request: string; open: boolean }
);
/** Each member of a union without its key. */
type Keyless<T> = T extends unknown ? Omit<T, 'key'> : never;
type NewEntry = Keyless<Entry>;

/** "A, B and C" in the reader's language. TypeScript's ES2020 library does not list this one yet. */
const listOf = (items: string[], locale: string): string => {
  const { ListFormat } = Intl as unknown as { ListFormat?: new (locale: string) => { format: (items: string[]) => string } };
  return ListFormat ? new ListFormat(locale === 'en' ? 'en-GB' : locale).format(items) : items.join(', ');
};

class RequestFailed extends Error {
  constructor(readonly status: number, readonly code?: string, message = '') { super(message); }
}

export function EditWithAI({ recordingKey, hidden, write, suggestion, onPlan, onSettings, writings, labelOf, uncertain, onBack, onSettled, onMeetingTitle, onPausePlayback,
  onPlayFrom, onImprove, onVoice, onSaveDetails, onExportAgain, exported }: {
  recordingKey: string;
  /** Kept mounted while the summary is shown, so the conversation is still there on return. */
  hidden: boolean;
  /** What the conversation was opened from: a finished write, or a suggestion that has not been written yet. */
  write?: ReplayWriting;
  suggestion?: WritingSuggestion;
  /** Shows the agreed name, instructions and length on the suggestion's card. */
  onPlan: (plan: WritePlan) => void;
  /** Opens the suggestion's form: name, instructions, length, voice, avatar and product. */
  onSettings: () => void;
  writings: readonly ReplayWriting[];
  labelOf: (item: ReplayWriting) => string;
  uncertain: readonly string[];
  onBack: () => void;
  onSettled: (writings: ReplayWriting[], names: ShownName[]) => void;
  onMeetingTitle: (title: string) => void;
  onPausePlayback: () => void;
  onPlayFrom?: (seconds: number) => void;
  onImprove: (request: string) => void;
  onVoice: () => void;
  onSaveDetails: (name: string, description: string) => Promise<boolean>;
  /** Missing when this person may not export. */
  onExportAgain?: (id: string, kind: Stale['kind']) => void;
  /** The export that is running or just finished. */
  exported?: { id: string; kind: Stale['kind']; stage: 'busy' | 'done' | 'error' };
}) {
  const { t, locale } = useI18n();
  const base = `/api/recordings/${encodeURIComponent(recordingKey)}`;
  const [thread, setThread] = useState<Entry[]>([]);
  const [text, setText] = useState('');
  /** The words came from the microphone and wait to be checked. */
  const [spoken, setSpoken] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [list, setList] = useState<ListedCorrection[]>([]);
  const [showList, setShowList] = useState(false);
  const [listError, setListError] = useState(false);
  const [details, setDetails] = useState<{ name: string; description: string }>();
  const [detailsState, setDetailsState] = useState<'saving' | 'failed'>();
  // On a phone the conversation fills the screen, which it cannot do from inside the panel: the panel's glass
  // effect holds fixed children. Its own element moves between the two places, so nothing in it is lost.
  const slot = useRef<HTMLDivElement>(null);
  const [host] = useState(() => {
    const element = document.createElement('div');
    element.style.display = 'contents';
    return element;
  });
  useLayoutEffect(() => {
    const phone = window.matchMedia('(max-width: 640px)');
    const place = () => (phone.matches ? document.body : slot.current)?.appendChild(host);
    place();
    phone.addEventListener('change', place);
    return () => {
      phone.removeEventListener('change', place);
      host.remove();
    };
  }, [host]);
  const nextKey = useRef(1);
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const detailsId = useId();
  const busy = thinking || saving;

  const add = useCallback((...items: NewEntry[]) =>
    setThread(current => [...current, ...items.map(item => ({ ...item, key: nextKey.current++ }) as Entry)]), []);
  /** Answered: its buttons go away and its words stay. */
  const close = (key: number) => setThread(current => current.map(item => item.key === key && 'open' in item ? { ...item, open: false } : item));

  const post = useCallback(async <T,>(body: object): Promise<T> => {
    const response = await authFetch(`${base}/writing/corrections`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new RequestFailed(response.status, data?.code, typeof data?.error === 'string' ? data.error : '');
    return data as T;
  }, [base]);

  useEffect(() => {
    let live = true;
    authFetch(`${base}/writing/corrections`, { cache: 'no-store' }).then(async response => {
      const data = response.ok ? await response.json() : null;
      if (live && Array.isArray(data?.corrections)) setList(data.corrections);
    }).catch(() => undefined);
    return () => { live = false; };
  }, [base]);

  // ── speaking ──
  const before = useRef('');
  const wrote = useRef('');
  const latest = useRef(text);
  latest.current = text;
  const voice = useVoiceInput({ tokenUrl: `${base}/voice-token`, locale, onText: heard => {
    // The last words may arrive after listening ended; by then the person may be editing or have sent it.
    if (latest.current !== wrote.current) return;
    const next = joinSpoken([before.current, heard]).slice(0, TALK_MESSAGE_LIMIT);
    wrote.current = latest.current = next;
    setText(next);
  } });
  const listening = voice.state !== 'idle';
  /** The quoted moment being played. On a phone the player is behind the conversation, so the same button stops it. */
  const [hearing, setHearing] = useState<TalkQuote>();
  function speak() {
    onPausePlayback();
    setHearing(undefined);
    before.current = text.trim();
    wrote.current = text;
    void voice.start();
  }
  function finishSpeaking() {
    voice.stop();
    setSpoken(true);
    requestAnimationFrame(() => field.current?.focus());
  }
  function discardSpeaking() {
    voice.cancel();
    setText(before.current);
    setSpoken(false);
    requestAnimationFrame(() => field.current?.focus());
  }
  const stopVoice = voice.cancel;
  useEffect(() => {
    if (!hidden) return;
    stopVoice();
    setHearing(undefined);
  }, [hidden, stopVoice]);

  // ── focus and scrolling ──
  useEffect(() => {
    if (hidden) return;
    // A phone would cover the question with its keyboard.
    if (window.matchMedia('(pointer: coarse)').matches) backButton.current?.focus();
    else field.current?.focus();
  }, [hidden]);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (box && !showList) box.scrollTop = thread.length ? box.scrollHeight : 0;
  }, [thread, thinking, showList, hidden]);
  useLayoutEffect(() => {
    const box = field.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${Math.min(box.scrollHeight, 132)}px`;
  }, [text, spoken, listening, hidden]);

  // ── talking ──
  function history(): TalkMessage[] {
    return thread.flatMap((item): TalkMessage[] => {
      switch (item.kind) {
        case 'me': return [{ role: 'user', text: item.text, line: item.line }];
        case 'ai': return [{ role: 'ai', text: item.text }];
        case 'options': case 'handoff': return [{ role: 'ai', text: item.reply }];
        case 'changes': return [{ role: 'ai', text: `${item.reply}\n${item.changes.map(change => `${change.before} → ${change.after}`).join('\n')}` }];
        case 'plan': return [{ role: 'ai', text: [item.reply, item.to.name, item.to.description].filter(Boolean).join('\n') }];
        case 'rename': return [{ role: 'ai', text: t('replay.edit.renameOffer', { from: item.from, to: item.to }) }];
        case 'done': return item.names.length ? [{ role: 'ai', text: t('replay.edit.doneMany', { names: item.names.join(', '), scope: '' }).trim() }] : [];
        default: return [];
      }
    });
  }

  async function ask(message: string, line?: number, again = false) {
    const words = message.trim().slice(0, TALK_MESSAGE_LIMIT);
    if (!words || busy) return;
    const messages = [...history(), ...(again ? [] : [{ role: 'user' as const, text: words, ...(line ? { line } : {}) }])].slice(-TALK_HISTORY_LIMIT);
    setShowList(false);
    // Only the newest question can be answered with its buttons.
    setThread(current => current.map(item => 'open' in item && item.kind !== 'done' && item.kind !== 'planned' && item.kind !== 'renamed' && item.kind !== 'failed' ? { ...item, open: false } : item));
    if (!again) add({ kind: 'me', text: words, line });
    setThinking(true);
    try {
      const reply = await post<TalkReply>({ action: 'talk', messages, uncertain,
        ...(suggestion ? { plan: { name: suggestion.name, description: suggestion.description, minutes: suggestion.minutes, choices: suggestion.choices } } : {}) });
      const items: NewEntry[] = [];
      if (reply.handoff) items.push({ kind: 'handoff', reply: reply.reply || t(reply.handoff === 'voice' ? 'replay.edit.handoffVoice' : 'replay.edit.handoff'), to: reply.handoff, request: words, open: true });
      else if (reply.changes?.length) items.push({ kind: 'changes', reply: reply.reply || t('replay.edit.willChange'), changes: reply.changes, writes: reply.writes ?? [], open: true });
      else if (reply.options?.length) items.push({ kind: 'options', reply: reply.reply, options: reply.options, people: reply.people, open: true });
      else if (reply.changes) items.push({ kind: 'ai', text: t('replay.edit.notFound') });
      else if (reply.reply && !reply.title && !reply.plan) items.push({ kind: 'ai', text: reply.reply });
      if (reply.plan) items.push({ kind: 'plan', reply: reply.changes?.length ? '' : reply.reply, ...reply.plan, open: true });
      if (reply.title) items.push({ kind: 'rename', ...reply.title, open: true });
      add(...items);
    } catch (error) {
      add({ kind: 'manual', request: words, open: true,
        reason: error instanceof RequestFailed && error.status !== 502 && error.status < 500 ? error.message : undefined });
    } finally {
      setThinking(false);
    }
  }

  function send() {
    if (!text.trim() || busy || listening) return;
    const words = text;
    setText('');
    wrote.current = '\u0000';
    setSpoken(false);
    voice.clearProblem();
    void ask(words);
  }

  // ── changing ──
  function settle(data: Settled) {
    setList(data.corrections);
    onSettled(data.writings, data.names);
    if (data.meetingTitle) onMeetingTitle(data.meetingTitle);
  }

  function outcome(data: Settled, names: string[], undo?: Undo) {
    const failed = data.results.filter(item => item.status === 'failed');
    const done = data.results.length - failed.length;
    const changed = new Set(data.results.filter(item => item.places > 0).map(item => item.id));
    const stale = data.writings.flatMap((item): Stale[] => !changed.has(item.id) ? [] : [
      ...(item.pdf ? [{ id: item.id, kind: 'pdf' as const }] : []), ...(item.markdownDoc ? [{ id: item.id, kind: 'markdown' as const }] : [])]);
    if (failed.length) add({ kind: 'failed', ids: failed.map(item => item.id), correct: done, names, undo, open: true });
    else add({ kind: 'done', names, writes: done, stale, undo, open: true });
  }

  /** Runs a change and shows it as work in progress; the pages behind keep playing. */
  async function change(body: object, writes: string[], done: (data: Settled) => void, failed: (error: unknown) => void) {
    if (busy) return;
    setSaving(true);
    add({ kind: 'working', writes });
    const finish = () => setThread(current => current.filter(item => item.kind !== 'working'));
    try {
      const data = await post<Settled>(body);
      finish();
      settle(data);
      done(data);
    } catch (error) {
      finish();
      failed(error);
    } finally {
      setSaving(false);
    }
  }

  const reopen = (key: number) => setThread(current => current.map(item => item.key === key && 'open' in item ? { ...item, open: true } : item));

  function correct(changes: readonly Pick<ProposedChange, 'kind' | 'before' | 'after'>[], writes: string[], from: number) {
    if (busy) return;
    close(from);
    add({ kind: 'me', text: t('replay.edit.correctEverywhere') });
    void change({ action: 'apply', corrections: changes }, writes, data => outcome(data,
      changes.filter(item => item.kind !== 'fact').map(item => item.after),
      data.added?.length ? { ids: data.added, restore: data.replaced ?? [] } : undefined),
    error => {
      add({ kind: 'ai', text: error instanceof RequestFailed && error.code === 'NOT_FOUND'
        ? t('replay.edit.notFoundWord', { word: changes[0].before }) : t('replay.edit.saveFailed') });
      reopen(from);
    });
  }

  function undo(ids: string[], restore: string[], key?: number) {
    if (busy) return;
    if (key !== undefined) close(key);
    setListError(false);
    void change({ action: 'undo', ids, restore }, writings.filter(item => item.status === 'READY').map(item => item.id), data => {
      // A correction undone from the list can no longer be undone from the conversation.
      setThread(current => current.map(item => (item.kind === 'done' || item.kind === 'failed') && item.undo?.ids.some(id => ids.includes(id)) ? { ...item, open: false } : item));
      const failed = data.results.filter(item => item.status === 'failed');
      if (failed.length) add({ kind: 'failed', ids: failed.map(item => item.id), correct: data.results.length - failed.length, names: [], open: true });
      else add({ kind: 'ai', text: t('replay.edit.undone') });
      if (!data.corrections.length || failed.length) setShowList(false);
    }, () => {
      if (key !== undefined) reopen(key);
      if (showList) setListError(true);
      else add({ kind: 'ai', text: t('replay.edit.saveFailed') });
    });
  }

  async function rename(from: string, to: string, key: number, back = false) {
    if (busy) return;
    close(key);
    setSaving(true);
    try {
      await post({ action: 'rename', title: to });
      onMeetingTitle(to);
      add(back ? { kind: 'ai', text: t('replay.edit.renameUndone', { title: to }) } : { kind: 'renamed', from, to, open: !!from });
    } catch (error) {
      reopen(key);
      add({ kind: 'ai', text: error instanceof RequestFailed && error.message ? error.message : t('replay.edit.saveFailed') });
    } finally {
      setSaving(false);
    }
  }

  /** Saves what a suggested write becomes. Nothing is generated. */
  async function savePlan(from: WritePlan, to: WritePlan, key: number, back = false) {
    if (busy || !suggestion) return;
    close(key);
    setSaving(true);
    try {
      if (to.name !== from.name || to.description !== from.description) {
        await post({ action: 'plan', id: suggestion.id, name: to.name, description: to.description });
      }
      onPlan(to);
      add(back ? { kind: 'ai', text: t('replay.edit.planUndone') } : { kind: 'planned', from, open: true });
      // Only the newest version can be taken back.
      setThread(current => current.map((item, index) => item.kind === 'planned' && index < current.length - 1 ? { ...item, open: false } : item));
    } catch {
      reopen(key);
      add({ kind: 'ai', text: t('replay.edit.saveFailed') });
    } finally {
      setSaving(false);
    }
  }

  function dismiss(key: number, reply = t('replay.edit.nothingChanged')) {
    close(key);
    add({ kind: 'ai', text: reply });
    field.current?.focus();
  }

  async function saveDetails() {
    if (!write || !details?.name.trim() || detailsState === 'saving') return;
    setDetailsState('saving');
    const saved = await onSaveDetails(details.name.trim(), details.description);
    setDetailsState(saved ? undefined : 'failed');
    if (saved) setDetails(undefined);
  }

  const label = (id: string) => {
    const item = writings.find(entry => entry.id === id);
    return item ? labelOf(item) : t('replay.edit.otherRecording');
  };
  const joined = (items: string[]) => listOf(items, locale);
  const scope = (count: number) => count === 1 ? t('replay.edit.scopeOne') : t('replay.edit.scopeAll', { n: count });
  const when = (at: string) => {
    const date = new Date(at);
    if (Number.isNaN(date.getTime())) return '';
    const time = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    return date.toDateString() === new Date().toDateString() ? t('replay.edit.today', { time })
      : `${date.toLocaleDateString(locale, { month: 'short', day: 'numeric' })} ${time}`;
  };
  const kindName = (kind: ProposedChange['kind']) => t(`replay.edit.kind.${kind}`);

  function quote(item: TalkQuote) {
    const at = item.mark ? item.text.indexOf(item.mark) : -1;
    const clock = item.sec === null ? '' : formatClock(item.sec);
    return <p className={s.quote}>
      {item.sec !== null && (onPlayFrom
        ? <button type="button" className={s.time} aria-label={hearing === item ? t('replay.edit.pause') : t('replay.edit.playFrom', { time: clock })}
          onClick={() => {
            if (listening) finishSpeaking();
            if (hearing === item) { onPausePlayback(); setHearing(undefined); }
            else { onPlayFrom(item.sec!); setHearing(item); }
          }}>{hearing === item ? <Pause aria-hidden="true" size={11} fill="currentColor" /> : <Play aria-hidden="true" size={11} fill="currentColor" />}{clock}</button>
        : <span className={s.time}>{clock}</span>)}
      <span>{at < 0 ? item.text : <>{item.text.slice(0, at)}<mark>{item.mark}</mark>{item.text.slice(at + item.mark!.length)}</>}</span>
    </p>;
  }

  function entry(item: Entry): ReactNode {
    switch (item.kind) {
      case 'me': return <p className={s.me}>{item.text}</p>;
      case 'ai': return <p className={s.ai}>{item.text}</p>;
      case 'changes': return <>
        <p className={s.ai}>{item.reply}</p>
        <div className={s.card}>
          {item.changes.map((change, index) => change.kind === 'fact' ? <div key={index} className={s.fact}>
            <div className={s.row}><p className={s.note}>{t('replay.edit.before')}</p><p className={`${s.ai} ${s.wrong}`}>{change.before}</p></div>
            <div className={s.row}><p className={s.note}>{t('replay.edit.after')}</p><p className={s.ai}>{change.after}</p>{change.quote && quote(change.quote)}</div>
          </div> : <div key={index} className={s.row}>
            <div className={s.change}><s>{change.before}</s><ArrowRight aria-hidden="true" size={15} /><b>{change.after}</b>
              <span>{kindName(change.kind)}{change.places > 0 && ' · ' + t(change.places === 1 ? 'replay.edit.onePlace' : 'replay.edit.places', { n: change.places })}</span></div>
            {change.quote && quote(change.quote)}
            {!!change.also?.length && <p className={s.note}>{t('replay.edit.alsoHeard', { names: joined(change.also) })}</p>}
            {change.onlyPerson && <p className={s.note}>{t('replay.edit.onlyPerson')}</p>}
          </div>)}
          <div className={s.row}><p className={s.note}>{item.writes.length
            ? t('replay.edit.updates', { writes: joined([...new Set(item.writes.map(label))]) }) : t('replay.edit.updatesNone')}</p></div>
        </div>
        {item.open && <div className={s.actions}>
          <button type="button" className={s.primary} disabled={busy} onClick={() => correct(item.changes, item.writes, item.key)}>{t('replay.edit.correctEverywhere')}</button>
          <button type="button" className={s.button} disabled={busy} onClick={() => dismiss(item.key)}>{t('replay.edit.notQuite')}</button>
        </div>}
      </>;
      case 'options': return <>
        <p className={s.ai}>{item.reply}</p>
        <div className={s.card}>{item.options.map((option, index) => <div key={index} className={s.row}>
          {quote(option)}
          {item.open && <div><button type="button" className={s.button} disabled={busy}
            onClick={() => ask(t('replay.edit.thisOneSays', { text: option.text }), option.line)}>{t('replay.edit.thisOne')}</button></div>}
        </div>)}</div>
        {item.open && item.people && <div><button type="button" className={s.link} disabled={busy}
          onClick={() => ask(t(item.options.length === 2 ? 'replay.edit.samePerson' : 'replay.edit.allSamePerson'))}>
          {t(item.options.length === 2 ? 'replay.edit.samePerson' : 'replay.edit.allSamePerson')}</button></div>}
      </>;
      case 'rename': return <>
        <p className={s.ai}>{item.from ? t('replay.edit.renameOffer', { from: item.from, to: item.to }) : t('replay.edit.nameOffer', { to: item.to })}</p>
        {item.open && <div className={s.actions}>
          <button type="button" className={s.primary} disabled={busy} onClick={() => rename(item.from, item.to, item.key)}>{t('replay.edit.rename')}</button>
          <button type="button" className={s.button} disabled={busy} onClick={() => dismiss(item.key)}>{t('replay.edit.notQuite')}</button>
        </div>}
      </>;
      case 'plan': return <>
        {item.reply && <p className={s.ai}>{item.reply}</p>}
        <div className={s.card}>
          <div className={s.row}><p className={s.note}>{t('replay.edit.planFor')}</p></div>
          {item.to.name !== item.from.name && <div className={s.row}><p className={s.note}>{t('replay.write.name')}</p>
            <p className={`${s.ai} ${s.wrong}`}>{item.from.name}</p><p className={s.ai}>{item.to.name}</p></div>}
          {item.to.description !== item.from.description && <div className={s.row}><p className={s.note}>{t('replay.edit.planInstructions')}</p>
            <p className={`${s.ai} ${s.wrong}`}>{item.from.description}</p><p className={s.ai}>{item.to.description}</p></div>}
          {item.to.minutes !== item.from.minutes && <div className={s.row}><p className={s.note}>{t('replay.write.length')}</p>
            <div className={s.change}><s>{writingLengthLabel(item.from.minutes, t)}</s><ArrowRight aria-hidden="true" size={15} /><b>{writingLengthLabel(item.to.minutes, t)}</b></div></div>}
        </div>
        {item.open && <div className={s.actions}>
          <button type="button" className={s.primary} disabled={busy} onClick={() => savePlan(item.from, item.to, item.key)}>{t('replay.edit.planUpdate')}</button>
          <button type="button" className={s.button} disabled={busy} onClick={() => dismiss(item.key)}>{t('replay.edit.notQuite')}</button>
        </div>}
      </>;
      case 'planned': return <>
        <p className={s.ai}>{t('replay.edit.planUpdated')}</p>
        <div className={s.actions}>
          <button type="button" className={s.button} onClick={onBack}>{t('replay.edit.toSuggestions')}</button>
          {item.open && <button type="button" className={s.link} disabled={busy}
            onClick={() => suggestion && savePlan(suggestion, item.from, item.key, true)}>{t('replay.edit.undo')}</button>}
        </div>
      </>;
      case 'renamed': return <>
        <p className={s.ai}>{t('replay.edit.renamed', { title: item.to })}</p>
        {item.open && <div><button type="button" className={s.link} disabled={busy} onClick={() => rename(item.to, item.from, item.key, true)}>{t('replay.edit.undo')}</button></div>}
      </>;
      case 'handoff': return <>
        <p className={s.ai}>{item.reply}</p>
        {item.open && <div className={s.actions}>
          <button type="button" className={s.primary} onClick={() => { close(item.key); if (suggestion) onSettings(); else if (item.to === 'voice') onVoice(); else onImprove(item.request); }}>
            {t(suggestion ? 'replay.edit.openSettings' : item.to === 'voice' ? 'replay.edit.openVoice' : 'replay.edit.openImprove')}</button>
          <button type="button" className={s.button} onClick={() => { close(item.key); field.current?.focus(); }}>{t('replay.edit.stay')}</button>
        </div>}
      </>;
      case 'working': return <>
        <p className={s.ai}>{t(item.writes.length === 1 ? 'replay.edit.workingOne' : item.writes.length ? 'replay.edit.working' : 'replay.edit.workingNone', { n: item.writes.length })}</p>
        {!!item.writes.length && <div className={s.card}>{item.writes.map(id => <div key={id} className={s.row}>
          <div className={s.progress}><i className={s.spinner} aria-hidden="true" /><span>{label(id)}</span><span>{t('replay.edit.correcting')}</span></div>
        </div>)}</div>}
      </>;
      case 'done': return <>
        <p className={s.ai}>{!item.writes ? t('replay.edit.doneNoWrites') : !item.names.length ? t('replay.edit.doneFacts', { scope: scope(item.writes) })
          : t(item.names.length === 1 ? 'replay.edit.doneOne' : 'replay.edit.doneMany', { names: joined(item.names), scope: scope(item.writes) })}</p>
        {!!item.writes && <p className={s.note}>{t('replay.edit.voiceNote')}</p>}
        {item.stale.map(file => {
          const stage = exported?.id === file.id && exported.kind === file.kind ? exported.stage : undefined;
          return <div key={file.id + file.kind} className={s.warning}>
            <p>{t(file.kind === 'pdf' ? 'replay.edit.stalePdf' : 'replay.edit.staleMarkdown', { name: label(file.id) })}</p>
            {onExportAgain && item.open && <button type="button" disabled={exported?.stage === 'busy' || stage === 'done'} onClick={() => onExportAgain(file.id, file.kind)}>
              {t(stage === 'busy' ? 'replay.edit.exporting' : stage === 'done' ? 'replay.edit.exported' : stage === 'error' ? 'replay.edit.exportFailed' : 'replay.edit.exportAgain')}</button>}
          </div>;
        })}
        <div className={s.actions}>
          <button type="button" className={s.button} onClick={onBack}>{t(suggestion ? 'replay.edit.toSuggestions' : 'replay.edit.seeSummary')}</button>
          {item.open && item.undo && <button type="button" className={s.link} disabled={busy}
            onClick={() => undo(item.undo!.ids, item.undo!.restore, item.key)}>{t('replay.edit.undo')}</button>}
        </div>
      </>;
      case 'failed': return <>
        <p className={s.error} role="alert">{t(item.ids.length === 1 ? 'replay.edit.writeFailed' : 'replay.edit.writesFailed', { names: joined(item.ids.map(label)) })}
          {item.correct > 0 && ' ' + t(item.correct === 1 ? 'replay.edit.otherCorrect' : 'replay.edit.othersCorrect', { n: item.correct })}</p>
        {item.open && <div className={s.actions}><button type="button" className={s.primary} disabled={busy} onClick={() => {
          close(item.key);
          void change({ action: 'retry' }, item.ids, data => outcome(data, item.names, item.undo), () => {
            reopen(item.key);
            add({ kind: 'ai', text: t('replay.edit.saveFailed') });
          });
        }}>{t('replay.edit.tryAgain')}</button>
          {item.undo && <button type="button" className={s.link} disabled={busy}
            onClick={() => undo(item.undo!.ids, item.undo!.restore, item.key)}>{t('replay.edit.undo')}</button>}</div>}
      </>;
      case 'manual': return <ManualCorrection open={item.open} busy={busy} reason={item.reason}
        onRetry={() => { close(item.key); void ask(item.request, undefined, true); }}
        onCorrect={(wrong, right) => correct([{ kind: 'term', before: wrong, after: right }],
          writings.filter(entry => entry.status === 'READY').map(entry => entry.id), item.key)} />;
    }
  }

  const problem = voice.problem && t(`replay.edit.voice.${voice.problem === 'mic-denied' || voice.problem === 'mic-missing' || voice.problem === 'quota' ? voice.problem
    : voice.problem === 'mic-busy' ? 'mic-busy' : 'network'}`);
  const tall = listening || (spoken && !!text);
  const sendButton = <button type="button" className={s.send} disabled={!text.trim() || busy} aria-label={t('replay.edit.send')} title={t('replay.edit.send')}
    onClick={send}><ArrowUp aria-hidden="true" size={18} /></button>;
  const micButton = <button type="button" className={s.mic} disabled={busy} aria-label={t('replay.edit.speak')} title={t('replay.edit.speak')}
    onClick={speak}><Mic aria-hidden="true" size={18} /></button>;

  return <div ref={slot} data-edit-talk className={s.slot}>{createPortal(<section className={s.panel} hidden={hidden} aria-label={t('replay.edit.title')}>
    <header className={s.head}>
      <button ref={backButton} type="button" className={s.icon} aria-label={t(suggestion ? 'replay.edit.toSuggestions' : 'replay.edit.back')} title={t(suggestion ? 'replay.edit.toSuggestions' : 'replay.edit.back')}
        onClick={() => { if (showList) setShowList(false); else onBack(); }}><ArrowLeft aria-hidden="true" size={18} /></button>
      <div><h2>{t('replay.edit.title')}</h2><p>{t(suggestion ? 'replay.edit.planScope' : 'replay.edit.scope')}</p></div>
      {list.length > 0 && <button type="button" className={s.corrections} aria-pressed={showList}
        onClick={() => { setListError(false); setShowList(value => !value); }}>{t('replay.edit.corrections')} · {list.length}</button>}
    </header>
    {suggestion && <button type="button" className={s.name} disabled={busy} onClick={() => { stopVoice(); onSettings(); }}>
      <b>{suggestion.name}</b><span>{t('replay.edit.planRow')}</span><ChevronRight aria-hidden="true" size={16} />
    </button>}
    {write && <button type="button" className={s.name} data-open={!!details} aria-expanded={!!details} aria-controls={detailsId}
      onClick={() => { setDetailsState(undefined); setDetails(details ? undefined : { name: write.name || labelOf(write), description: write.description ?? '' }); }}>
      <b>{write.name || labelOf(write)}</b><span>{t('replay.edit.nameRow')}</span>{details ? <ChevronUp aria-hidden="true" size={16} /> : <ChevronDown aria-hidden="true" size={16} />}
    </button>}
    {details && <form id={detailsId} className={s.details} onSubmit={event => { event.preventDefault(); void saveDetails(); }}>
      <label className={s.field}>{t('replay.write.name')}
        <input required maxLength={WRITING_NAME_LIMIT} value={details.name} onChange={event => setDetails({ ...details, name: event.target.value })} /></label>
      <label className={s.field}>{t('replay.write.description')}
        <textarea rows={2} maxLength={WRITING_DESCRIPTION_LIMIT} value={details.description}
          onChange={event => setDetails({ ...details, description: event.target.value })} /></label>
      {detailsState === 'failed' && <p className={s.error} role="alert">{t('replay.edit.detailsFailed')}</p>}
      <div className={`${s.actions} ${s.end}`}>
        <button type="button" className={s.button} onClick={() => setDetails(undefined)}>{t('common.cancel')}</button>
        <button type="submit" className={s.primary} disabled={!details.name.trim() || detailsState === 'saving'}>{t(detailsState === 'saving' ? 'replay.write.saving' : 'common.save')}</button>
      </div>
    </form>}

    <div ref={scroller} className={s.thread} role={showList ? undefined : 'log'} aria-busy={busy}>
      {showList ? <>
        {listError && <p className={s.error} role="alert">{t('replay.edit.saveFailed')}</p>}
        <ul className={s.card}>{list.map(item => <li key={item.id} className={s.row}>
          <div className={s.listed}><div className={s.change}><s>{item.before}</s><ArrowRight aria-hidden="true" size={15} /><b>{item.after}</b></div>
            <button type="button" className={s.link} disabled={busy} aria-label={t('replay.edit.undoNamed', { name: item.after })}
              onClick={() => undo([item.id], [])}>{t('replay.edit.undo')}</button></div>
          <p className={s.note}>{[kindName(item.kind), item.also?.length ? t('replay.edit.also', { names: item.also.join(', ') }) : '',
            [item.by, when(item.at)].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}</p>
        </li>)}</ul>
        <p className={s.note}>{t('replay.edit.listNote')}</p>
      </> : <>
        <p className={s.ai}>{t(suggestion ? 'replay.edit.planOpening' : 'replay.edit.opening')}</p>
        {uncertain.length > 0 && !thread.length && <>
          <p className={s.note}>{t('replay.edit.unsure')}</p>
          <div className={s.chips}>{uncertain.map(term => <button key={term} type="button" className={s.chip} title={term} onClick={() => {
            const next = t('replay.edit.chipText', { term });
            setText(next);
            setSpoken(false);
            requestAnimationFrame(() => {
              field.current?.focus();
              field.current?.setSelectionRange(next.length, next.length);
            });
          }}>{term}</button>)}</div>
        </>}
        {thread.map(item => <div key={item.key} className={s.entry} data-kind={item.kind}>{entry(item)}</div>)}
        {thinking && <p className={s.thinking}><i className={s.spinner} aria-hidden="true" />{t('replay.edit.thinking')}</p>}
      </>}
    </div>

    {!showList && <>
      {problem && !listening && <p className={`${s.warning} ${s.problem}`} role="alert">{problem}</p>}
      <div className={s.composer} data-tall={tall} data-listening={listening}>
        {listening ? <p className={s.heard}>{text || <span>{t(voice.state === 'starting' ? 'replay.edit.voice.starting' : 'replay.edit.voice.listening')}</span>}</p>
          : <textarea ref={field} rows={tall ? 2 : 1} maxLength={TALK_MESSAGE_LIMIT} value={text} aria-label={t('replay.edit.message')} placeholder={t(suggestion ? 'replay.edit.planPlaceholder' : 'replay.edit.placeholder')}
            onChange={event => { setText(event.target.value); if (!event.target.value) setSpoken(false); }}
            onKeyDown={event => {
              // Enter that picks a Chinese or Japanese word must not send.
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
              event.preventDefault();
              send();
            }} />}
        {listening ? <div className={s.tools}>
          <button type="button" className={s.mic} aria-label={t('replay.edit.voice.cancel')} title={t('replay.edit.voice.cancel')} onClick={discardSpeaking}><X aria-hidden="true" size={16} /></button>
          <span className={s.wave} aria-hidden="true">{voice.levels.map((level, index) => <i key={index} style={{ height: 4 + Math.round(level * 20) }} />)}</span>
          <span className={s.timer}>{formatClock(voice.seconds)}</span>
          <button type="button" className={s.send} aria-label={t('replay.edit.voice.finish')} title={t('replay.edit.voice.finish')} disabled={voice.state === 'starting'}
            onClick={finishSpeaking}><Check aria-hidden="true" size={16} /></button>
        </div> : tall ? <div className={s.tools}><span className={s.timer} data-check role="status">{t('replay.edit.voice.check')}</span>{micButton}{sendButton}</div>
          : <>{micButton}{sendButton}</>}
      </div>
    </>}
  </section>, host)}</div>;
}

/** When the AI cannot answer, a correction can still be written by hand. */
function ManualCorrection({ open, busy, reason, onRetry, onCorrect }: {
  open: boolean; busy: boolean; reason?: string; onRetry: () => void; onCorrect: (wrong: string, right: string) => void;
}) {
  const { t } = useI18n();
  const [wrong, setWrong] = useState('');
  const [right, setRight] = useState('');
  return <>
    {reason && <p className={s.error} role="alert">{reason}</p>}
    <p className={s.ai} role="alert">{t('replay.edit.unavailable')}</p>
    {open && <>
      <form className={s.card} onSubmit={event => { event.preventDefault(); onCorrect(wrong.trim(), right.trim()); }}>
        <div className={`${s.row} ${s.manual}`}>
          <label className={s.field}>{t('replay.edit.heard')}<input required maxLength={100} value={wrong} onChange={event => setWrong(event.target.value)} /></label>
          <label className={s.field}>{t('replay.edit.shouldBe')}<input required maxLength={100} value={right} onChange={event => setRight(event.target.value)} /></label>
          <div className={s.actions}><button type="submit" className={s.primary} disabled={busy || !wrong.trim() || !right.trim() || wrong.trim() === right.trim()}>{t('replay.edit.correctEverywhere')}</button></div>
        </div>
      </form>
      <div><button type="button" className={s.link} disabled={busy} onClick={onRetry}>{t('replay.edit.askAgain')}</button></div>
    </>}
  </>;
}
