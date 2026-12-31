'use client';

import { prepareAvatarEdits } from './LipSyncStatus';
import { WritingPortraitPicker } from './WritingPortraitPicker';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { PlaybackLanguages } from '@/lib/WritingLanguageSelect';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import {
  DEFAULT_WRITING_LANGUAGE, WRITING_DESCRIPTION_LIMIT, writingLengthChoices, writingLengthLabel, WRITING_VOICES, isWritingLength, isWritingVoice,
  type ReplayWriting,
} from '@/lib/replayWriting';
import s from '@/styles/Replay.module.css';

/**
 * WritingEditDialog — voice, language, duration and brief of an AI Write
 *
 * A new voice alone keeps the text. The other settings take effect by writing the text again.
 * An improved copy is tied to the write it came from, so only its playback settings can change.
 */
export function WritingEditDialog({ recordingKey, endpoint, writing, availableLanguages, meetingSeconds, canRegenerate, onSaved, onClose }: {
  recordingKey: string;
  endpoint: string;
  writing: ReplayWriting;
  availableLanguages: string[];
  meetingSeconds: number;
  /** False without a transcript to write from */
  canRegenerate: boolean;
  onSaved: (writings: ReplayWriting[], regenerating: boolean, selectedId?: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const savedLanguage = writing.language ?? DEFAULT_WRITING_LANGUAGE;
  const savedPrompt = writing.prompt || writing.description;
  const [portraitRef, setPortraitRef] = useState<string | null>(writing.portraitRef ?? null);
  const portraitChanged = portraitRef !== (writing.portraitRef ?? null);
  const [voice, setVoice] = useState(writing.voice);
  const [languages, setLanguages] = useState(availableLanguages);
  const languageChanged = languages.length !== availableLanguages.length || languages.some(l => !availableLanguages.includes(l));
  const spoken = writing.presentation?.slides.reduce((sum, slide) => sum + slide.seconds, 0) ?? 0;
  const choices = writingLengthChoices(Math.min(meetingSeconds || Infinity, Math.max(spoken * 2, writing.minutes * 60)), writing.minutes);
  const initialMinutes = choices.includes(writing.minutes) ? writing.minutes : 'auto';
  const [minutes, setMinutes] = useState<ReplayWriting['minutes'] | 'auto'>(initialMinutes);
  const [prompt, setPrompt] = useState(savedPrompt);
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState<'saveFailed' | 'startFailed' | null>(null);
  const improved = !!writing.sourceId;
  const textChanged = minutes !== initialMinutes || prompt.trim() !== savedPrompt.trim();
  const canRewrite = canRegenerate && !improved && !languageChanged && !!prompt.trim();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function submit(regenerate: boolean) {
    if (submitting || portraitRef === '') return;
    setSubmitting(true);
    setFailed(null);
    const id = writing.id;
    const name = writing.name || writing.presentation?.title || '';
    const patch = !regenerate || improved;
    try {
      const response = await authFetch(endpoint, {
        method: patch ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch
          ? { id, name, description: writing.description, voice, portraitRef, languages }
          : { id, name, description: prompt.trim(), prompt: prompt.trim(), minutes, voice, portraitRef, language: savedLanguage, type: writing.type, regenerate: true }),
      });
      if (!response.ok) throw new Error('Could not save AI Write');
      const { writings, selectedId }: { writings: ReplayWriting[]; selectedId?: string } = await response.json();
      if (portraitRef || writing.portraitRef) prepareAvatarEdits(recordingKey, writings, selectedId ?? id, !!portraitRef);
      onSaved(writings, regenerate, selectedId);
    } catch {
      setFailed(regenerate ? 'startFailed' : 'saveFailed');
      setSubmitting(false);
    }
  }

  return <dialog ref={dialog} className={s.writingDialog} aria-labelledby="writing-edit-title" onCancel={event => {
    event.preventDefault();
    if (!submitting) onClose();
  }}>
    <form onSubmit={event => event.preventDefault()}>
      <div className={s.writingDialogHeader}>
        <h2 id="writing-edit-title">{t('replay.write.editTitle')}</h2>
        <button type="button" className={s.replayBtn} aria-label={t('replay.write.close')} disabled={submitting} onClick={onClose}>
          <X aria-hidden="true" />
        </button>
      </div>
      <fieldset className={s.writingFields} disabled={submitting}>
        <label>{t('replay.write.voice')}
          <span className={s.writingSelect}>
            <select value={voice} onChange={event => { if (isWritingVoice(event.target.value)) setVoice(event.target.value); }}>
              {WRITING_VOICES.map(item => <option key={item} value={item}>{t(`replay.write.voice.${item}`)}</option>)}
            </select>
            <ChevronDown aria-hidden="true" />
          </span>
        </label>
        <WritingPortraitPicker recordingKey={recordingKey} value={portraitRef} onChange={setPortraitRef} />
        <fieldset disabled={textChanged} className={s.languageFields}><PlaybackLanguages languages={languages} onChange={setLanguages} /></fieldset>
        <label>{t('replay.write.length')}
          <span className={s.writingSelect}>
            <select disabled={improved || languageChanged} value={minutes} onChange={event => {
              const value = event.target.value === 'auto' ? 'auto' : Number(event.target.value);
              if (value === 'auto' || isWritingLength(value)) setMinutes(value);
            }}>
              <option value="auto">{t('replay.write.autoLength')}</option>
              {choices.map(item => <option key={item} value={item}>{writingLengthLabel(item, t)}</option>)}
            </select>
            <ChevronDown aria-hidden="true" />
          </span>
        </label>
        <label>{t('replay.write.prompt')}
          <textarea rows={4} disabled={improved || languageChanged} maxLength={WRITING_DESCRIPTION_LIMIT} value={prompt}
            onChange={event => setPrompt(event.target.value)} />
        </label>
        <p className={s.muted}>{t(!canRegenerate ? 'replay.write.regenerateNoTranscript'
          : improved ? 'replay.write.regenerateImproved' : 'replay.write.regenerateNote')}</p>
      </fieldset>
      {failed && <p className={s.writingDialogError} role="alert">{t(`replay.write.${failed}`)}</p>}
      <div className={s.writingActions}>
        <button type="button" className={s.replayBtn} disabled={submitting} onClick={onClose}>{t('replay.write.cancel')}</button>
        <button type="button" className={s.replayBtn} disabled={submitting || portraitRef === '' || textChanged || !languages.length || (!portraitChanged && !languageChanged && voice === writing.voice)}
          onClick={() => void submit(false)}>{t('replay.write.save')}</button>
        <button type="button" className={s.primaryBtn} disabled={submitting || portraitRef === '' || !canRewrite}
          onClick={() => void submit(true)}>{t(submitting ? 'replay.write.saving' : 'replay.write.regenerateAll')}</button>
      </div>
    </form>
  </dialog>;
}
