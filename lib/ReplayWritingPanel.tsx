'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Pencil, Play, Undo2, Plus, X, Check, Menu, Sparkles, Trash2, FileDown } from 'lucide-react';
import { authFetch } from '@/lib/kloudSession';
import { useI18n } from '@/lib/i18n';
import {
  DEFAULT_WRITING_VOICE, WRITING_DESCRIPTION_LIMIT, WRITING_LENGTHS, WRITING_NAME_LIMIT,
  WRITING_TYPES, WRITING_VOICES, isWritingLength, isWritingVoice,
  type ReplayWriting, type WritingBrief, type WritingSuggestion, type WritingType, type WritingVoice, type WritingLength,
} from '@/lib/replayWriting';
import type { MeetingPresentation } from '@/lib/meetingPresentation';
import type { ShareShot } from '@/lib/shareShot';
import { printReplayWriting } from '@/lib/printReplayWriting';
import s from '@/styles/Replay.module.css';

const improvementOptions = ['speakers', 'terms', 'review'] as const;
type ImprovementOption = (typeof improvementOptions)[number];

type Draft = Omit<WritingBrief, 'minutes'> & {
  id: string;
  voice: WritingVoice;
  minutes: WritingLength | 'auto';
  mode: 'new' | 'edit' | 'improve' | 'delete' | 'apply';
  sourceId?: string;
  checks: ImprovementOption[];
  type?: WritingType;
};

export function ReplayWritingPanel({
  recordingKey, canManage, hasTranscript, shots, activeWriting, onSmartPlay, onReturn, onSelectionChange, scriptHostRef, playbackHostRef, legacy, legacyFocus,
}: {
  recordingKey: string;
  canManage: boolean;
  hasTranscript: boolean;
  shots: ShareShot[];
  activeWriting?: string;
  onSmartPlay: (id: string, presentation: MeetingPresentation) => void;
  onReturn: () => void;
  onSelectionChange: (id: string | null, presentation: MeetingPresentation | null) => void;
  scriptHostRef: (element: HTMLDivElement | null) => void;
  playbackHostRef: (element: HTMLDivElement | null) => void;
  legacy?: ReactNode;
  legacyFocus?: number;
}) {
  const { t } = useI18n();
  const endpoint = `/api/recordings/${encodeURIComponent(recordingKey)}/writing`;
  const [writings, setWritings] = useState<ReplayWriting[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [requestFailed, setRequestFailed] = useState(false);
  const [suggestions, setSuggestions] = useState<WritingSuggestion[]>();
  const [suggestionFailed, setSuggestionFailed] = useState(false);
  const [choosingSuggestion, setChoosingSuggestion] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);
  const [selected, setSelected] = useState(activeWriting ?? (legacy && (legacyFocus || !canManage) ? 'legacy' : ''));
  const [draft, setDraft] = useState<Draft>();
  const [submitting, setSubmitting] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLDetailsElement>(null);
  const actions = useRef<HTMLDetailsElement>(null);
  const draftOpen = Boolean(draft || choosingSuggestion);

  useEffect(() => {
    const element = dialog.current;
    if (!draftOpen || !element) return;
    element.showModal();
    element.querySelector<HTMLElement>('textarea[required], input[required], input[type=checkbox]:enabled, [data-cancel]')?.focus();
    return () => element.close();
  }, [draftOpen]);

  useEffect(() => {
    function closePicker(event: PointerEvent) {
      for (const menu of [picker.current, actions.current]) {
        if (menu && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
      }
    }
    document.addEventListener('pointerdown', closePicker);
    return () => document.removeEventListener('pointerdown', closePicker);
  }, []);

  const pending = writings.some(item => item.status === 'GENERATING');
  const hasSavedWrite = writings.some(item => item.status !== 'FAILED');
  const canCreate = canManage && hasTranscript;
  const current = writings.find(item => item.id === selected);
  const presenting = Boolean(current && activeWriting === current.id);

  const selectedPresentation = current?.presentation ?? null;
  useEffect(() => {
    onSelectionChange(selectedPresentation ? selected : null, selectedPresentation);
  }, [onSelectionChange, selected, selectedPresentation]);

  const load = useCallback(async (signal: AbortSignal) => {
    const response = await authFetch(endpoint, { cache: 'no-store', signal });
    if (!response.ok) throw new Error('Could not load AI Writes');
    const { writings: saved }: { writings: ReplayWriting[] } = await response.json();
    if (!signal.aborted) setWritings(saved);
    return saved;
  }, [endpoint]);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then(entries => {
      if (controller.signal.aborted) return;
      const first = entries.find(item => item.status === 'READY') ?? entries[0];
      if (first) setSelected(value => value || first.id);
    }).catch(() => {
      if (!controller.signal.aborted) setLoadFailed(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    if (legacyFocus) {
      setChoosingSuggestion(false);
      setDraft(undefined);
      setSelected('legacy');
    }
  }, [legacyFocus]);

  const shouldSuggest = canCreate && !loading && !loadFailed && (!hasSavedWrite || choosingSuggestion) && suggestions === undefined && !suggestionFailed;
  useEffect(() => {
    if (!shouldSuggest) return;
    const controller = new AbortController();
    authFetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recommend: true }), signal: controller.signal,
    }).then(response => {
      if (!response.ok) throw new Error('Could not analyze meeting');
      return response.json();
    }).then(result => {
      if (!controller.signal.aborted) setSuggestions(result?.suggestions ?? []);
    }).catch(() => {
      if (!controller.signal.aborted) setSuggestionFailed(true);
    });
    return () => controller.abort();
  }, [endpoint, shouldSuggest]);

  useEffect(() => {
    if (!pending || submitting) return;
    const controller = new AbortController();
    let timer: number;
    async function poll() {
      await load(controller.signal).catch(() => undefined);
      if (!controller.signal.aborted) timer = window.setTimeout(poll, 3500);
    }
    timer = window.setTimeout(poll, 3500);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [load, pending, submitting]);

  function selectWrite(id: string) {
    if (picker.current) picker.current.open = false;
    setSelected(id);
    setChoosingSuggestion(false);
    setExportFailed(false);
    setDraft(undefined);
    setRequestFailed(false);
  }

  function openDraft(brief?: WritingBrief, item?: ReplayWriting, mode: Draft['mode'] = item?.presentation ? 'edit' : 'new', checks: ImprovementOption[] = [], type?: WritingType) {
    if (actions.current) {
      actions.current.open = false;
      actions.current.querySelector('summary')?.focus();
    }
    if (activeWriting) onReturn();
    setRequestFailed(false);
    setChoosingSuggestion(false);
    setDraft({
      id: mode === 'improve' && item?.presentation ? crypto.randomUUID() : item?.id ?? crypto.randomUUID(),
      name: brief?.name ?? '',
      description: mode === 'improve' && item?.presentation
        ? checks.map(check => t(`replay.write.improvement.${check}.prompt`)).join('\n\n')
        : brief?.description ?? '',
      minutes: item && (item.presentation || item.sourceId) ? item.minutes : brief?.minutes ?? 'auto',
      voice: item?.voice ?? DEFAULT_WRITING_VOICE,
      mode,
      checks,
      type,
      sourceId: mode === 'improve' ? (item?.presentation ? item.id : item?.sourceId) : undefined,
    });
  }

  async function save(entry: Draft) {
    if (submitting) return;
    setSubmitting(true);
    setRequestFailed(false);
    try {
      const editing = entry.mode === 'edit';
      const deleting = entry.mode === 'delete';
      const applying = entry.mode === 'apply';
      const response = await authFetch(endpoint, {
        method: deleting ? 'DELETE' : editing || applying ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(applying ? { id: entry.id, applyRepair: true } : deleting ? { id: entry.id } : editing
          ? { id: entry.id, name: entry.name, description: entry.description, voice: entry.voice }
          : { id: entry.id, prompt: entry.description, minutes: entry.minutes, voice: entry.voice, type: entry.type, sourceId: entry.sourceId }),
      });
      if (!response.ok) throw new Error('Could not save AI Write');
      const { writings: saved, selectedId }: { writings: ReplayWriting[]; selectedId?: string } = await response.json();
      setWritings(saved);
      selectWrite(deleting ? (saved.find(item => item.status === 'READY') ?? saved[0])?.id ?? (legacy && !canCreate ? 'legacy' : '') : selectedId ?? entry.id);
    } catch {
      setRequestFailed(true);
    } finally {
      setSubmitting(false);
    }
  }

  function chooseNewWrite() {
    if (actions.current) {
      actions.current.open = false;
      actions.current.querySelector('summary')?.focus();
    }
    setSuggestionFailed(false);
    setChoosingSuggestion(true);
  }

  function suggestionList() {
    return <>
      {suggestionFailed ? <div role="alert">
        <p>{t('replay.write.analysisFailed')}</p>
        <button type="button" className={s.tab} onClick={() => setSuggestionFailed(false)}>{t('replay.write.retry')}</button>
      </div> : suggestions === undefined ? (
        <div className={s.writingAnalysis} role="status">
          <span className={s.writingSpinner} aria-hidden="true" />
          <div><strong>{t('replay.write.analyzing')}</strong><p>{t('replay.write.analysisDetail')}</p></div>
        </div>
      ) : suggestions.length ? <>
        <p className={s.muted}>{t('replay.write.chooseSuggestion')}</p>
        {WRITING_TYPES.map(type => {
          const group = suggestions.filter(suggestion => suggestion.type === type);
          return group.length > 0 && <section key={type}>
            <h3>{t(`replay.write.type.${type}`)}</h3>
            <div className={s.writingSuggestions}>
              {group.map(suggestion => (
                <button key={suggestion.name} type="button"
                  onClick={() => openDraft(suggestion, undefined, 'new', [], suggestion.type)}>
                  <strong>{suggestion.name}</strong><span>{suggestion.description}</span>
                </button>
              ))}
            </div>
          </section>;
        })}
      </> : <p className={s.muted}>{t('replay.write.noSuggestions')}</p>}
      {(suggestions !== undefined || suggestionFailed) &&
        <button type="button" className={s.tab} onClick={() => openDraft()}>{t('replay.write.customPrompt')}</button>}
    </>;
  }

  async function exportPdf(presentation: MeetingPresentation, title: string) {
    setExportFailed(false);
    setExporting(true);
    try {
      await printReplayWriting(presentation, title, shots, {
        screenshot: t('replay.write.pdfScreenshot'),
        unavailable: t('replay.write.pdfScreenshotUnavailable'),
        review: t('replay.write.reviewTerms'),
      });
    } catch {
      setExportFailed(true);
    } finally {
      setExporting(false);
    }
  }

  function voiceField() {
    if (!draft) return null;
    return (
      <label>{t('replay.write.voice')}
        <span className={s.writingSelect}>
          <select value={draft.voice} onChange={event => {
            const voice = event.target.value;
            if (isWritingVoice(voice)) setDraft({ ...draft, voice });
          }}>
            {WRITING_VOICES.map(voice => <option key={voice} value={voice}>{t(`replay.write.voice.${voice}`)} · {t(`replay.write.voiceStyle.${voice}`)}</option>)}
          </select>
          <ChevronDown aria-hidden="true" />
        </span>
        <small className={s.muted}>{t(`replay.write.voiceStyle.${draft.voice}`)}</small>
      </label>
    );
  }

  if (loading) return <p className={s.writingNotice} role="status">{t('replay.loading')}</p>;
  if (loadFailed) return (
    <div className={s.tabBody}>
      <p className={s.writingNotice} role="alert">{t('replay.write.loadFailed')}</p>
      {legacy}
    </div>
  );

  const writeName = (item: ReplayWriting) => item.name || t(item.id.startsWith('legacy-') ? 'replay.write.legacyName' : 'replay.write.newTitle', { n: item.minutes });

  const repairOriginal = draft?.mode === 'apply' ? writings.find(item => item.id === current?.sourceId) : undefined;
  const repairSpeakers = draft?.mode === 'apply'
    ? [...new Map(current?.presentation?.slides.flatMap(slide =>
      slide.attribution ? [[slide.attribution.key, slide.attribution.name] as const] : [])).values()]
    : [];
  const validDraft = draft && (draft.mode === 'delete' || draft.mode === 'apply' ||
    (draft.mode === 'edit' ? draft.name.trim() : draft.description.trim()));

  return (
    <div className={s.tabBody}>
      {hasSavedWrite && <div className={s.writingToolbar}>
        {writings.length || legacy ? (
          <details ref={picker} className={s.writingPicker + ' ' + s.writingSavedPicker} onKeyDown={event => {
            if (event.key === 'Escape' && event.currentTarget.open) {
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }
          }}>
            <summary className={s.writingSavedTrigger}>
              <span>
                <span className={s.writingPickerLabel}>{t('replay.write.select')}</span>
                <span className={s.writingPickerTitle}>
                  {current ? writeName(current) : t(selected === 'legacy' ? 'replay.write.meetingNotes' : 'replay.write.selectPlaceholder')}
                </span>
              </span>
              <ChevronDown aria-hidden="true" />
            </summary>
            <div className={s.writingMenu}>
              {writings.map(item => (
                <button key={item.id} type="button" aria-current={selected === item.id ? 'true' : undefined}
                  onClick={() => { selectWrite(item.id); picker.current?.querySelector('summary')?.focus(); }}>
                  <span>{writeName(item)}</span>
                  {selected === item.id && <Check aria-hidden="true" />}
                </button>
              ))}
              {legacy && <button type="button" aria-current={selected === 'legacy' ? 'true' : undefined}
                onClick={() => { selectWrite('legacy'); picker.current?.querySelector('summary')?.focus(); }}>
                <span>{t('replay.write.meetingNotes')}</span>
                {selected === 'legacy' && <Check aria-hidden="true" />}
              </button>}
            </div>
          </details>
        ) : <span className={s.muted}>{t('replay.write.noSaved')}</span>}
        {(canManage || presenting || current?.presentation) && <details ref={actions} className={s.writingPicker + ' ' + s.writingActionPicker}
          onKeyDown={event => {
            if (event.key === 'Escape' && event.currentTarget.open) {
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }
          }}>
          <summary className={s.writingNew + ' ' + s.writingIconLabel} aria-label={t('replay.write.actions')}>
            <Menu aria-hidden="true" />
          </summary>
          <div className={s.writingMenu + ' ' + s.writingActionMenu}>
            {presenting && <button type="button" onClick={() => {
              if (actions.current) {
                actions.current.open = false;
                actions.current.querySelector('summary')?.focus();
              }
              onReturn();
            }}><Undo2 aria-hidden="true" /><span>{t('replay.write.originalPlayback')}</span></button>}
            {current?.presentation && <button type="button" disabled={exporting} onClick={() => {
              if (actions.current) {
                actions.current.open = false;
                actions.current.querySelector('summary')?.focus();
              }
              if (current.presentation) void exportPdf(current.presentation, writeName(current));
            }}><FileDown aria-hidden="true" /><span>{t('replay.write.exportPdf')}</span></button>}
            {canManage && <>
              <button type="button" disabled={!current?.presentation}
                onClick={() => current && openDraft(current, current, 'edit')}><Pencil aria-hidden="true" /><span>{t('replay.write.edit')}</span></button>
              <button type="button" disabled={!canCreate} onClick={chooseNewWrite}>
                <Plus aria-hidden="true" /><span>{t('replay.write.newButton')}</span></button>
              <button type="button" disabled={!current?.presentation || !canCreate}
                onClick={() => current && openDraft(current, current, 'improve')}><Sparkles aria-hidden="true" /><span>{t('replay.write.improve')}</span></button>
              <button type="button" disabled={!current?.presentation || !canCreate}
                onClick={() => current && openDraft(current, current, 'improve', ['speakers', 'review'])}>
                <Sparkles aria-hidden="true" /><span>{t('replay.write.repairSpeakers')}</span>
              </button>
              {current?.canApplyRepair && <button type="button"
                disabled={!writings.some(item => item.id === current.sourceId && item.presentation)}
                onClick={() => openDraft(current, current, 'apply')}>
                <Check aria-hidden="true" /><span>{t('replay.write.applyRepair')}</span>
              </button>}
              <button type="button" disabled={!current || current.status === 'GENERATING'}
                className={s.writingDanger} onClick={() => current && openDraft({ ...current, name: writeName(current) }, current, 'delete')}>
                <Trash2 aria-hidden="true" /><span>{t('replay.write.delete')}</span></button>
            </>}
          </div>
        </details>}
      </div>}
      {exportFailed && <p role="alert" className={s.writingNotice}>{t('replay.write.exportFailed')}</p>}

      {(draft || choosingSuggestion) && <dialog ref={dialog} className={s.writingDialog} aria-labelledby="ai-write-dialog-title"
        onCancel={event => {
          event.preventDefault();
          if (!submitting) selectWrite(selected);
        }}>
        {choosingSuggestion ? <div className={s.writingNewDialog}>
          <div className={s.writingDialogHeader}>
            <h2 id="ai-write-dialog-title">{t('replay.write.newTitle')}</h2>
            <button type="button" className={s.tab} data-cancel aria-label={t('replay.write.close')}
              onClick={() => setChoosingSuggestion(false)}><X aria-hidden="true" /></button>
          </div>
          {suggestionList()}
        </div> : draft && <form onSubmit={event => {
          event.preventDefault();
          if (validDraft) void save(draft);
        }}>
          <div className={s.writingDialogHeader}>
            <h2 id="ai-write-dialog-title">{t(draft.mode === 'apply' ? 'replay.write.applyRepair' : draft.mode === 'improve' ? 'replay.write.improve' : draft.mode === 'delete' ? 'replay.write.deleteTitle' : draft.mode === 'edit' ? 'replay.write.editTitle' : 'replay.write.newTitle')}</h2>
            <button type="button" className={s.tab} aria-label={t('replay.write.close')} disabled={submitting}
              onClick={() => selectWrite(selected)}><X aria-hidden="true" /></button>
          </div>
          <fieldset className={s.writingFields} disabled={submitting}>
            {draft.mode === 'apply' ? <>
              <p className={s.writingDeleteNote}>{t('replay.write.applyRepairConfirm', {
                name: repairOriginal ? writeName(repairOriginal) : '',
              })}</p>
              {repairSpeakers.length > 0 && <p className={s.muted}>
                {t('replay.write.repairSpeakerCount', { n: repairSpeakers.length })}{' '}{repairSpeakers.join(', ')}
              </p>}
              <details open>
                <summary>{t('replay.write.reviewRepairedPassages')}</summary>
                <ol className={s.writingRepairPreview}>
                  {current?.presentation?.slides.map((slide, index) => (
                    <li key={index}><strong>{slide.title}</strong><p>{slide.narration}</p></li>
                  ))}
                </ol>
              </details>
              {repairOriginal?.presentation && <details>
                <summary>{t('replay.write.reviewOriginalPassages')}</summary>
                <ol className={s.writingRepairPreview}>
                  {repairOriginal.presentation.slides.map((slide, index) => (
                    <li key={index}><strong>{slide.title}</strong><p>{slide.narration}</p></li>
                  ))}
                </ol>
              </details>}
              {Boolean(current?.presentation?.reviewTerms?.length) && <div>
                <strong>{t('replay.write.reviewTerms')}</strong>
                <ul>{current?.presentation?.reviewTerms?.map(term => <li key={term}>{term}</li>)}</ul>
              </div>}
            </> : draft.mode === 'delete' ? <p className={s.writingDeleteNote}>
              {t('replay.write.deleteConfirm', { name: draft.name })}
            </p> : draft.mode === 'improve' ? <>
              <p className={s.muted}>{t('replay.write.improveCopy')}</p>
              <div className={s.writingChecks}>
                {improvementOptions.map(option => (
                  <label key={option}>
                    <input type="checkbox" checked={draft.checks.includes(option)} onChange={event => {
                      const instruction = t(`replay.write.improvement.${option}.prompt`);
                      const checked = event.target.checked;
                      const paragraphs = draft.description.trim()
                        .split(/\n[ \t]*\n/).filter(paragraph => paragraph && paragraph !== instruction);
                      const description = (checked ? [...paragraphs, instruction] : paragraphs).join('\n\n');
                      if (description.length > WRITING_DESCRIPTION_LIMIT) return;
                      setDraft({ ...draft, description, checks: checked ? [...draft.checks, option] :
                        draft.checks.filter(check => check !== option) });
                    }} />
                    <span>{t(`replay.write.improvement.${option}`)}</span>
                  </label>
                ))}
                <label className={s.writingComingSoon}>
                  <input type="checkbox" disabled />
                  <span>{t('replay.write.improvement.shared')}</span>
                </label>
              </div>
              <label>{t('replay.write.improvementPrompt')}
                <textarea rows={5} maxLength={WRITING_DESCRIPTION_LIMIT} value={draft.description}
                  placeholder={t('replay.write.improvementHint')}
                  onChange={event => setDraft({ ...draft, description: event.target.value })} />
              </label>
            </> : draft.mode === 'edit' ? <>
              <label>{t('replay.write.name')}
                <input required maxLength={WRITING_NAME_LIMIT} value={draft.name}
                  onChange={event => setDraft({ ...draft, name: event.target.value })} />
              </label>
              <label>{t('replay.write.description')}
                <textarea rows={2} maxLength={WRITING_DESCRIPTION_LIMIT} value={draft.description}
                  onChange={event => setDraft({ ...draft, description: event.target.value })} />
              </label>
              {voiceField()}
            </> : <>
              <label>{t('replay.write.prompt')}
                <textarea required rows={4} maxLength={WRITING_DESCRIPTION_LIMIT} value={draft.description}
                  placeholder={t('replay.write.promptExample')}
                  onChange={event => setDraft({ ...draft, description: event.target.value })} />
              </label>
              <details className={s.writingOptions}>
                <summary>{t('replay.write.playbackSettings')}</summary>
                <div className={s.writingSettings}>
                  <label>{t('replay.write.length')}
                    <span className={s.writingSelect}>
                      <select value={draft.minutes} onChange={event => {
                        const minutes = event.target.value === 'auto' ? 'auto' : Number(event.target.value);
                        if (minutes === 'auto' || isWritingLength(minutes)) setDraft({ ...draft, minutes });
                      }}>
                        <option value="auto">{t('replay.write.autoLength')}</option>
                        {WRITING_LENGTHS.map(minutes => <option key={minutes} value={minutes}>{t('replay.minutes', { n: minutes })}</option>)}
                      </select>
                      <ChevronDown aria-hidden="true" />
                    </span>
                  </label>
                  {voiceField()}
                </div>
              </details>
            </>}
          </fieldset>
          {requestFailed && <p className={s.writingDialogError} role="alert">
            {t(draft.mode === 'apply' ? 'replay.write.applyRepairFailed' : draft.mode === 'delete' ? 'replay.write.deleteFailed' : draft.mode === 'edit' ? 'replay.write.saveFailed' : 'replay.write.startFailed')}
          </p>}
          <div className={s.writingActions}>
            <button type="button" className={s.tab} data-cancel disabled={submitting}
              onClick={() => selectWrite(selected)}>{t('replay.write.cancel')}</button>
            <button type="submit" className={draft.mode === 'delete' ? s.writingDeleteButton : s.primaryBtn}
              disabled={submitting || !validDraft}>
              {t(submitting ? 'replay.write.saving' : draft.mode === 'apply' ? 'replay.write.applyRepair' : draft.mode === 'delete' ? 'replay.write.delete' : draft.mode === 'edit' ? 'replay.write.save' : draft.mode === 'improve' ? 'replay.write.createImproved' : 'replay.write.generate')}
            </button>
          </div>
        </form>}
      </dialog>}

      {selected === 'legacy' ? <>
        {!hasSavedWrite && canCreate && <button type="button" className={s.tab} onClick={() => selectWrite('')}>
          {t('replay.write.suggestions')}
        </button>}
        {legacy}
      </> : current?.presentation ? (
        <div className={s.scroll + ' ' + s.writingContent}>
          <div className={s.writingHeading}>
            <h2>{writeName(current)}</h2>
          </div>
          {current.description && <p className={s.muted}>{current.description}</p>}
          <p className={s.muted}>{t('replay.write.voiceSelected', { voice: t(`replay.write.voice.${current.voice}`) })}</p>
          {presenting ? <div ref={playbackHostRef} /> : (
            <button type="button" className={s.primaryBtn + ' ' + s.writingIconLabel} onClick={() => {
              if (current.presentation) onSmartPlay(current.id, current.presentation);
            }}><Play aria-hidden="true" /><span>{t('replay.write.aiPlay')}</span></button>
          )}
          {presenting ? (
            <div ref={scriptHostRef} className={s.smartScript} aria-label={t('replay.write.script')} />
          ) : current.presentation.slides.map((slide, index) => (
            <section key={index}><h3>{slide.title}</h3><p>{slide.narration}</p></section>
          ))}
          {!presenting && Boolean(current.presentation.reviewTerms?.length) && (
            <section className={s.writingReview}>
              <h3>{t('replay.write.reviewTerms')}</h3>
              <ul>{current.presentation.reviewTerms?.map(term => <li key={term}>{term}</li>)}</ul>
            </section>
          )}
          <p className={s.muted}>{t('replay.aiNote')}</p>
        </div>
      ) : current?.status === 'GENERATING' ? (
        <p className={s.writingNotice} role="status">{current.name ? t('replay.write.generating', { name: current.name }) : t('replay.write.writing')}</p>
      ) : (
        <div className={s.scroll + ' ' + s.writingContent}>
          {current?.status === 'FAILED' && <>
            <p role="alert">{t('replay.write.failed')}</p>
            {canCreate && <button type="button" className={s.tab}
              onClick={() => openDraft({ ...current, name: writeName(current) }, current, current.sourceId ? 'improve' : 'new')}>{t('replay.write.retry')}</button>}
          </>}
          {canCreate && !hasSavedWrite ? (
            <>
              {suggestions !== undefined && <h2>{t('replay.write.suggestions')}</h2>}
              {suggestionList()}
              {legacy && <button type="button" className={s.tab} onClick={() => selectWrite('legacy')}>
                {t('replay.write.meetingNotes')}
              </button>}
            </>
          ) : !current && (legacy ?? <p>{t(hasTranscript ? 'replay.write.emptyViewer' : 'replay.write.noTranscript')}</p>)}
        </div>
      )}
    </div>
  );
}
