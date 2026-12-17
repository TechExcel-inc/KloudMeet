'use client';
import { useEffect, useRef, useState } from 'react';
import { ReviewScene } from './ReviewScene';
import { authFetch } from './kloudSession';
import { useI18n } from './i18n';
import { validateDraft, type SpecDraft, type ReviewBrief } from './specReview';
import { WRITING_LANGUAGES, type ReplayWriting, type WritingLanguage } from './replayWriting';
import s from '../styles/SpecReview.module.css';

const pilot = 'http://127.0.0.1:5197';
type Capture = { id: string; image: string };
const stamp = (sec: number) =>
  Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0');
async function read(response: Response) {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw Error(data?.error || 'Review unavailable. Check your session and retry.');
  return data;
}
export function SpecReview({
  endpoint,
  id,
  minutes,
  recordingKey,
  onCancel,
  onSave,
  revise = false,
}: {
  endpoint: string;
  id: string;
  minutes: number;
  recordingKey: string;
  onCancel: () => void;
  revise?: boolean;
  onSave: (items: ReplayWriting[], outputId: string) => void;
}) {
  const { locale, t } = useI18n();
  useEffect(() => {
    window.speechSynthesis?.getVoices();
  }, []);
  const tr = (en: string, zh: string) => (locale === 'zh' ? zh : en);
  const [brief, setBrief] = useState<ReviewBrief>();
  const [prompt, setPrompt] = useState('');
  const [language, setLanguage] = useState<WritingLanguage>('auto');
  const [linked, setLinked] = useState<boolean | null>(null);
  const [scope, setScope] = useState('');
  const [code, setCode] = useState('');
  const [route, setRoute] = useState('pilot');
  const [target, setTarget] = useState('https://meet.kloud.cn');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [shots, setShots] = useState<Capture[]>([]);
  const [draft, setDraft] = useState<SpecDraft>();
  const [connected, setConnected] = useState(false);
  const [investigate, setInvestigate] = useState(true);
  const confirmation = useRef('');
  const session = useRef('');
  const abort = useRef<AbortController | null>(null);
  const saving = busy === 'save';
  function local(action: string, extra: object = {}, token = session.current) {
    return fetch(pilot, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ action, ...extra }),
      signal: action === 'cancel' ? undefined : abort.current?.signal,
    }).then(read);
  }
  function request(action: string, extra: object = {}) {
    return authFetch(endpoint + '/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: abort.current?.signal,
      body: JSON.stringify({ action, id, minutes, revise, source: brief?.source, ...extra }),
    }).then(read);
  }
  async function run(label: string, job: () => Promise<void>) {
    if (abort.current) return;
    const controller = (abort.current = new AbortController());
    setBusy(label);
    setError('');
    try {
      await job();
    } catch (e) {
      if (!controller.signal.aborted)
        setError(
          e instanceof TypeError
            ? tr(
                'Start the local SiMeet Pilot and allow local network access.',
                '请启动本地 SiMeet Pilot 并允许本地网络访问。',
              )
            : e instanceof Error
              ? e.message
              : 'Review failed',
        );
    } finally {
      if (abort.current === controller) {
        abort.current = null;
        setBusy('');
      }
    }
  }
  useEffect(() => {
    void run('review', async () => {
      const { prompt, language, linked, ...evidence } = await request('review');
      if (!abort.current || abort.current.signal.aborted) return;
      setBrief(evidence);
      if (revise) {
        setPrompt(prompt || '');
        setLanguage(language || 'auto');
        setLinked(linked);
        if (!prompt)
          setError(
            tr(
              'AI could not suggest a prompt. Enter your own or reopen to retry.',
              'AI 未能生成提示词。请自行输入或重新打开重试。',
            ),
          );
      }
    });
    return () => {
      abort.current?.abort();
      abort.current = null;
      if (session.current) void local('cancel').catch(() => {});
    };
  }, [id]);
  const capture = (explore = false) =>
    run(explore ? 'explore' : 'capture', async () => {
      const data = await local(explore ? 'explore' : 'capture', {
        shot: shots[shots.length - 1]?.id,
        scope,
      });
      if (explore) setInvestigate(false);
      if (data.image) setShots((list) => [...list, data]);
      if (data.finding) setScope((value) => value + '\n' + data.finding);
    });
  const steps = [tr('Evidence', '依据'), tr('Walkthrough', '产品演示'), tr('Draft', '草稿')];
  const stage = draft ? 2 : connected ? 1 : 0;
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.scrollIntoView({ block: 'start' });
  }, [stage]);
  return (
    <section ref={panel} className={s.review}>
      <header>
        {steps.map((text, i) => (
          <span key={i} aria-current={stage === i ? 'step' : undefined}>
            {i + 1} · {text}
          </span>
        ))}
      </header>
      {brief && (
        <>
          <strong>{brief.topic}</strong>
          {revise && !connected && (
            <p>
              {tr(
                'EAD Pilot will help you compare the meeting with SiMeet’s current behavior, capture screenshots and improve the coding and testing spec. You’ll review the draft before anything is saved.',
                'EAD Pilot 将协助你对照会议内容检查 SiMeet 当前功能、采集截图并改进编程与测试规格。保存前可审阅草稿。',
              )}
            </p>
          )}
          {revise && (
            <small>
              {linked === false
                ? tr(
                    'SiMeet has no linked P1 project. Approval saves a new LiveDoc only.',
                    'SiMeet 尚未关联 P1 项目。批准后仅保存新 LiveDoc。',
                  )
                : tr(
                    'After approval, the original stays unchanged and EAD Pilot requests a new requirement in the linked P1 project.',
                    '批准后保留原稿，并由 EAD Pilot 向关联的 P1 项目提交新需求。',
                  )}
            </small>
          )}
          <small>SiMeet · GPT-6.3 Astra · {minutes} min</small>
          <details open={!connected && !revise}>
            <summary>
              {tr('Meeting evidence', '会议依据')} ({brief.lines.length})
            </summary>
            {brief.lines.map((line) => (
              <p key={line.id}>
                <b>{stamp(line.sec)}</b> {line.text}
              </p>
            ))}
          </details>
          <fieldset disabled={!!busy}>
            {!connected ? (
              <>
                {revise && (
                  <label>
                    {t('replay.write.improvementPrompt')}
                    <textarea
                      rows={5}
                      maxLength={1500}
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                    />
                  </label>
                )}
                <div className={s.options}>
                  {revise && (
                    <label>
                      {t('replay.write.language')}
                      <select
                        value={language}
                        onChange={(e) => setLanguage(e.target.value as WritingLanguage)}
                      >
                        {WRITING_LANGUAGES.map((lang) => (
                          <option key={lang} value={lang}>
                            {t('replay.write.language.' + lang)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    {tr('Product environment', '产品环境')}
                    <select value={target} onChange={(e) => setTarget(e.target.value)}>
                      <option value="https://meet.kloud.cn">Production · meet.kloud.cn</option>
                      <option>http://localhost:3201</option>
                      <option>http://127.0.0.1:3201</option>
                    </select>
                  </label>
                </div>
                <label>
                  <a href={pilot} target="_blank" rel="noreferrer">
                    {tr(
                      'Get a single-use code from the local Pilot ↗',
                      '从本地 Pilot 获取一次性验证码 ↗',
                    )}
                  </a>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder={tr('Paste pairing code', '粘贴配对码')}
                    value={code}
                    onChange={(e) => setCode(e.target.value.trim())}
                  />
                </label>
                <p>
                  {tr(
                    'Opening the product sends the excerpts above to the selected assistant. Sign in directly in the new Chrome window.',
                    '打开产品将向所选助手发送以上会议摘录。请在新 Chrome 窗口中直接登录。',
                  )}
                </p>
                <div className={s.options}>
                  <label>
                    {tr('Review with', '使用')}
                    <select value={route} onChange={(e) => setRoute(e.target.value)}>
                      <option value="pilot">Pilot X for Codex</option>
                      <option value="mcp">Codex + EAD Pilot MCP</option>
                    </select>
                  </label>
                  <button
                    className={s.primary}
                    disabled={!/^[a-f0-9]{48}$/.test(code) || (revise && !prompt.trim())}
                    onClick={() =>
                      void run('open', async () => {
                        const data = await local(
                          'open',
                          {
                            target,
                            route,
                            recording: recordingKey,
                            brief: revise
                              ? {
                                  ...brief,
                                  improvementPrompt: prompt.trim(),
                                  outputLanguage: language,
                                }
                              : brief,
                          },
                          code,
                        );
                        session.current = data.id;
                        setScope(revise ? [prompt.trim(), data.scope].join('\n\n') : data.scope);
                        setConnected(true);
                        setCode('');
                      })
                    }
                  >
                    {revise
                      ? t('replay.write.improve')
                      : tr('Open product and review', '打开产品并审阅')}
                  </button>
                </div>
              </>
            ) : !draft ? (
              <>
                <p>
                  {tr(
                    'Show the issue in Chrome, then capture that screen. Remove sensitive images. Explore sends the last capture to Astra and may open one read-only control.',
                    '在 Chrome 中展示问题，然后截屏。请移除敏感图片。探索会将最后一张截图发送至 Astra，并可能打开一个只读控件。',
                  )}
                </p>
                <div className={s.gallery}>
                  {shots.map((shot, i) => (
                    <div key={shot.id}>
                      <img
                        src={'data:image/jpeg;base64,' + shot.image}
                        alt={'Capture ' + (i + 1)}
                      />
                      <button
                        onClick={() =>
                          void run('remove', async () => {
                            await local('remove', { shot: shot.id });
                            setShots((list) => list.filter((a) => a.id !== shot.id));
                          })
                        }
                      >
                        {tr('Remove', '移除')} {i + 1}
                      </button>
                    </div>
                  ))}
                </div>
                <div>
                  <button disabled={shots.length >= 6} onClick={() => void capture()}>
                    {tr('Capture screen', '截取画面')}
                  </button>{' '}
                  <button
                    disabled={!shots.length || shots.length >= 6}
                    onClick={() => void capture(true)}
                  >
                    {tr('Explore with Astra', '让 Astra 探索')}
                  </button>
                </div>
                <label>
                  {tr('Confirm what needs to change', '确认改进范围')}
                  <textarea
                    rows={6}
                    maxLength={6000}
                    value={scope}
                    onChange={(e) => setScope(e.target.value)}
                  />
                </label>
                {shots.length > 0 && shots.length < 6 && (
                  <label style={{ display: 'flex', alignItems: 'start' }}>
                    <input
                      type="checkbox"
                      checked={investigate}
                      onChange={(e) => setInvestigate(e.target.checked)}
                    />
                    {tr(
                      'Let Astra check one more screen before writing. You can review any new capture first.',
                      '撰写前让 Astra 再检查一个界面。新增截图需先审阅。',
                    )}
                  </label>
                )}
                <small>
                  {tr(
                    'Send the scope and remaining screenshots to Astra. Nothing is filed yet.',
                    '将范围及保留的截图发送至 Astra。此时不会提交到 ProjectOne。',
                  )}
                </small>
                <button
                  className={s.primary}
                  disabled={!shots.length || !scope.trim()}
                  onClick={() =>
                    void run('write', async () => {
                      if (investigate && shots.length < 6) {
                        const extra = await local('explore', {
                          shot: shots[shots.length - 1].id,
                          scope,
                        });
                        setInvestigate(false);
                        if (extra.image) {
                          setShots((list) => [...list, extra]);
                          setScope((value) => value + '\n' + extra.finding);
                          setError(
                            tr(
                              'Astra found another screen. Check it and confirm the updated evidence.',
                              'Astra 发现了新界面。请检查并确认新增依据。',
                            ),
                          );
                          return;
                        }
                      }
                      const digests = await Promise.all(
                        shots.map(async (shot) => {
                          const bytes = new TextEncoder().encode(shot.image);
                          const hash = await crypto.subtle.digest('SHA-256', bytes);
                          return Array.from(new Uint8Array(hash), (n) =>
                            n.toString(16).padStart(2, '0'),
                          ).join('');
                        }),
                      );
                      confirmation.current = (
                        await request('confirm', { scope, route, target, digests })
                      ).confirmation;
                      const data = await local('write', {
                        confirmed: true,
                        source: brief.source,
                        scope,
                      });
                      setDraft(validateDraft(data.draft, brief.lines, shots.length));
                    })
                  }
                >
                  {tr('Confirm and Write', '确认并撰写')}
                </button>
              </>
            ) : (
              <>
                {draft.scenes.map((scene, i) => (
                  <article key={i}>
                    <strong>
                      {i + 1}. {scene.title}
                    </strong>{' '}
                    · {stamp(brief.lines.find((l) => l.id === scene.sourceId)!.sec)}
                    <ReviewScene
                      scene={scene}
                      loadVoice={async (parts) =>
                        (await local('preview', { language: draft.language, parts })).clips
                      }
                      image={shots[scene.shot].image}
                      language={draft.language}
                      zh={locale === 'zh'}
                    />
                    {(['observation', 'change', 'test'] as const).map((key, k) => (
                      <label key={key}>
                        {
                          [
                            tr('Observed', '现状'),
                            tr('Expected', '预期'),
                            tr('Acceptance test', '验收测试'),
                          ][k]
                        }
                        <textarea
                          rows={Math.min(
                            8,
                            Math.max(2, Math.ceil(scene[key].length / (locale === 'zh' ? 24 : 42))),
                          )}
                          maxLength={600}
                          value={scene[key]}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              scenes: draft.scenes.map((item, n) =>
                                n === i ? { ...item, [key]: e.target.value } : item,
                              ),
                            })
                          }
                        />
                      </label>
                    ))}
                    {scene.marks.map((mark, at) => (
                      <button
                        key={at}
                        type="button"
                        title={tr('Remove callout', '移除标注')}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            scenes: draft.scenes.map((item, n) =>
                              i === n
                                ? { ...item, marks: item.marks.filter((_, idx) => idx !== at) }
                                : item,
                            ),
                          })
                        }
                      >
                        {mark.label || mark.shape} ×
                      </button>
                    ))}
                  </article>
                ))}
                <button onClick={() => setDraft(undefined)}>
                  {tr('Revise walkthrough', '修改演示')}
                </button>
                <p>
                  {revise && linked === false
                    ? tr(
                        'Approval shares the new LiveDoc with recording viewers. No P1 project is linked.',
                        '批准后录像观看者可查看新 LiveDoc。未关联 P1 项目。',
                      )
                    : tr(
                        'Approval shares these scenes with recording viewers and requests filing in ProjectOne.',
                        '批准后，录像观看者可查看这些场景，并提交至 ProjectOne。',
                      )}
                </p>
                <button
                  className={s.primary}
                  onClick={() =>
                    void run('save', async () => {
                      const result = await request('approve', {
                        draft: validateDraft(draft, brief.lines, shots.length),
                        approved: true,
                        confirmation: confirmation.current,
                        scope,
                        target,
                        route,
                        images: shots.map((a) => a.image),
                      });
                      onSave(result.writings, result.outputId);
                    })
                  }
                >
                  {revise && linked === false
                    ? tr('Approve and Save', '批准并保存')
                    : tr('Approve and File', '批准并提交')}
                </button>
              </>
            )}
          </fieldset>
        </>
      )}
      {busy && (
        <p role="status">
          {(
            {
              review: revise
                ? tr(
                    'Preparing an AI prompt from the meeting and current spec…',
                    '正在根据会议和现有规格生成提示词…',
                  )
                : tr('Loading meeting evidence…', '正在加载会议依据…'),
              open: tr('Opening Chrome and reviewing evidence…', '正在打开 Chrome 并审阅依据…'),
              write: tr('Writing scenes and timing annotations…', '正在撰写场景和标注…'),
              save: tr('Saving approved spec…', '正在保存…'),
              explore: tr('Inspecting the product…', '正在检查产品…'),
            } as Record<string, string>
          )[busy] || tr('Working…', '处理中…')}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <button disabled={saving} onClick={onCancel}>
        {tr('Cancel review', '取消审阅')}
      </button>
    </section>
  );
}
