'use client';
import { useEffect, useRef, useState } from 'react';
import type { Event as MeetingEvent } from './meetingEvidence';
import { walkthrough } from './specWalkthrough';
import { ReviewScene } from './ReviewScene';
import { authFetch } from './kloudSession';
import { useI18n } from './i18n';
import { validateDraft, type SpecDraft, type ReviewBrief } from './specReview';
import { WRITING_LANGUAGES, writingLengthLabel, type ReplayWriting, type WritingLanguage } from './replayWriting';
import s from '../styles/SpecReview.module.css';

import { assistantIds, assistantNames, type Ready, type Assistant } from './pilotSummaryTiming';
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
  productId,
  minutes,
  recordingKey,
  onCancel, onRetry, customTopic,
  onSave,
  revise = false, initialRoute, ready, initialPrompt, initialLanguage,
}: {
  endpoint: string;
  id: string;
  productId?: number;
  minutes: number;
  recordingKey: string;
  onCancel: () => void;
  onRetry: () => void;
  customTopic?: { name: string; description: string };
  initialPrompt?: string; initialLanguage?: WritingLanguage;
  revise?: boolean; initialRoute?: Assistant; ready?: Ready[];
  onSave: (items: ReplayWriting[], outputId: string) => void;
}) {
  const { locale, t } = useI18n();
  useEffect(() => {
    window.speechSynthesis?.getVoices();
  }, []);
  const tr = (en: string, zh: string) => (locale === 'zh' ? zh : en);
  const [matchedId, setMatchedId] = useState(productId);
  const [matches, setMatches] = useState<{id:number;name:string}[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [brief, setBrief] = useState<ReviewBrief>();
  const [prompt, setPrompt] = useState('');
  const [language, setLanguage] = useState<WritingLanguage>('auto');
  const [linked, setLinked] = useState<boolean | null>(null);
  const [scope, setScope] = useState('');
  const [code, setCode] = useState('');
  const account = useRef('');
  const grant = useRef('');
  const [connection, setConnection] = useState<'checking' | 'ready' | 'offline' | 'paired'>(
    'checking',
  );
  const [approval, setApproval] = useState('');
  function remember(token: string) {
    grant.current = token;
    setConnection(token ? 'paired' : 'ready');
    try {
      if (token) localStorage.setItem(account.current, token);
      else localStorage.removeItem(account.current);
    } catch {
      /* Private browsing can limit storage to this dialog. */
    }
  }
  async function detect(pilotAccount: string) {
    account.current = 'simeet.pilot.' + pilotAccount;
    let token = '';
    try {
      token = localStorage.getItem(account.current) || '';
    } catch {}
    try {
      const status = await fetch(pilot, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ action: 'status' }),
        signal: AbortSignal.timeout(4000),
      }).then(read);
      remember(status.connected ? token : '');
    } catch {
      setConnection('offline');
    }
  }
  async function authorize() {
    const signal = abort.current!.signal;
    if (code) {
      if (!/^[a-f0-9]{48}$/.test(code))
        throw Error(
          tr(
            'Check the single-use code or clear it to connect automatically.',
            '请检查一次性配对码，或清空后自动连接。',
          ),
        );
      return code;
    }
    const popup = grant.current ? null : window.open('about:blank', '_blank');
    if (popup) popup.opener = null;
    try {
      if (grant.current) {
        if ((await local('status', {}, grant.current)).connected) return grant.current;
        remember('');
      }
      setBusy('pair');
      const { id, secret } = await local('connect');
      const href = pilot + '/authorize/' + id;
      setApproval(href);
      if (popup && !popup.closed) popup.location.replace(href);
      const deadline = Date.now() + 120000;
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        signal.throwIfAborted();
        const result = await local('poll', { id }, secret);
        if (result.state === 'waiting' && Date.now() >= deadline) throw Error(t('replay.write.approval.expired'));
        if (result.state === 'waiting') continue;
        if (result.state === 'denied')
          throw Error(tr('Pilot access declined. No review started.', '已拒绝连接，未启动审阅。'));
        if (result.state !== 'connected')
          throw Error(tr('Pilot approval expired. Please try again.', '授权已过期，请重试。'));
        remember(result.token);
        return result.token as string;
      }
    } finally {
      setApproval('');
      try {
        if (popup && !popup.closed && popup.location.href === 'about:blank') popup.close();
      } catch {}
    }
  }
  const [route, setRoute] = useState<string>(initialRoute ?? '');
  useEffect(() => {
    if (!route && initialRoute) setRoute(initialRoute);
  }, [route, initialRoute]);
  const [target, setTarget] = useState('https://meet.kloud.cn');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [shots, setShots] = useState<Capture[]>([]);
  const [draft, setDraft] = useState<SpecDraft>();
  const [connected, setConnected] = useState(false);
  const [verified, setVerified] = useState<string[]>([]);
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
      body: JSON.stringify({ action, id, productId: matchedId, minutes, customTopic, revise, source: brief?.source, ...extra }),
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
      const { prompt, language, linked, pilotAccount, ...evidence } = await request('review');
      if (!abort.current || abort.current.signal.aborted) return;
      if (Array.isArray(evidence.matches)) { setMatches(evidence.matches); return; }
      setMatches([]);
      setBusy('detect');
      await detect(pilotAccount);
      if (!abort.current || abort.current.signal.aborted) return;
      setBrief(evidence);
      if (revise) {
        setPrompt(initialPrompt || prompt || '');
        setLanguage(initialLanguage || language || 'auto');
        setLinked(linked);
        if (!initialPrompt && !prompt)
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
  }, [id, initialLanguage, initialPrompt, attempt]);
  async function inspect(initial: string) {
    setBusy('explore');
    setInvestigate(false);
    await walkthrough(async (action, body) => {
      const data = await local(action, body);
      if (action === 'explore' && data.finding && 'shot' in body && typeof body.shot === 'string') {
        const id = body.shot;
        setVerified(ids => [...ids, id]);
      }
      return data;
    }, initial, (shot) => setShots((list) => [...list, shot]), setScope, brief?.depth);
  }
  function openProduct() {
    if (!brief) return;
    started.current = true;
    void run('open', async () => {
      if (!route) throw Error(t('replay.write.assistant'));
      if (revise && !prompt.trim())
        throw Error(tr('Enter an AI prompt to start.', '请输入 AI 提示词。'));
      const authorization = await authorize();
      abort.current!.signal.throwIfAborted();
      setBusy('open');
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
        authorization,
      );
      if (!data.autoExplore) {
        await local('cancel', {}, data.id).catch(() => {});
        setCode('');
        throw Error(
          tr(
            'Restart the updated local Pilot and pair again to enable automatic exploration.',
            '请重启已更新的本地 Pilot 并重新配对以启用自动探索。',
          ),
        );
      }
      session.current = data.id;
      if (route !== 'mcp') try { localStorage.setItem('kloudmeet-ai-write-assistant', route); } catch {}
      const initial = (
        revise ? [prompt.trim(), data.scope].join('\n\n') : data.scope
      ).slice(0, 6000);
      setScope(initial);
      setConnected(true);
      setCode('');
      await inspect(initial);
    });
  }
  // A previous grant covers the read-only walkthrough. Do not reopen on rerender or retry without consent.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || revise || !brief || busy || error || connected || connection !== 'paired' ||
        !route || !ready?.some(r => r.route === route)) return;
    started.current = true;
    openProduct();
  }, [brief, busy, error, connected, connection, route, ready, revise]);

  const capture = (explore = false) =>
    run(explore ? 'explore' : 'capture', async () => {
      const data = await local(explore ? 'explore' : 'capture', {
        shot: shots[shots.length - 1]?.id,
        automatic: true,
        scope,
      });
      if (explore) {
        setInvestigate(false);
        if (data.finding) setVerified(ids => [...ids, shots[shots.length - 1].id]);
      }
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
      {!connected && <p>{tr(
        'Pilot X will match the product, open Chrome and check the controls discussed in the meeting. You can watch live and sign in there if asked. It will use read-only checks and screenshots to draft the changes and acceptance tests.',
        'Pilot X 将匹配产品，在 Chrome 中打开相关界面，按会议讨论的内容进行只读检查。你可以实时观看，如需登录请在该窗口完成。检查结果和截图将用于编写改进方案和验收测试。',
      )}</p>}
      {!brief && !busy && matches.length > 0 && (
        <label>{tr('Which product should Pilot X check?', '请选择需要检查的产品')}
          <select value={matchedId ?? ''} onChange={event => {
            setMatchedId(Number(event.target.value));
            setAttempt(n => n + 1);
          }}>
            <option value="" disabled>{t('replay.write.product')}</option>
            {matches.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
      )}
      {brief && (
        <>
          <strong>{brief.topic}</strong>
          {revise && (
            <small>
              {linked === false
                ? tr(
                    'SiMeet has no linked P1 project. Approval saves a new LiveDoc only.',
                    'SiMeet 尚未关联 P1 项目。批准后仅保存新 LiveDoc。',
                  )
                : tr(
                    'Approval saves a new LiveDoc. You can file it in P1 separately.',
                    '批准后保存新的 LiveDoc，可另行提交到 P1。',
                  )}
            </small>
          )}
          <small>SiMeet · {route === 'mcp' ? 'Codex + MCP' : ready?.find(r => r.route === route)?.model ?? 'Pilot X'} · {writingLengthLabel(minutes, t)}</small>
          <details>
            <summary>
              {tr('Meeting evidence', '会议依据')} ({brief.lines.length})
            </summary>
            {brief.lines.map((line) => (
              <p key={line.id}>
                <b>{stamp(line.sec)}</b> {line.text}
              </p>
            ))}
            {brief.context && <details>
              <summary>{tr('Chat, pages and screen evidence', '聊天、文档页面和屏幕依据')}</summary>
              {brief.context.split('\n').map((row, index) => {
                const item = JSON.parse(row) as MeetingEvent;
                const label = {chat: tr('Chat', '聊天'), ink: tr('Annotation', '批注'),
                  document: tr('Document', '文档'), screen: tr('Shared screen', '共享屏幕')}[item.kind];
                return <p key={index}>
                  <b>{stamp(item.sec)} · {label}</b> {item.action !== 'host_view' && item.by}
                  {item.attachment && <span> · {item.attachment}</span>}
                  {item.page != null && <span> · {tr('Page', '页')} {item.page}</span>}
                  {item.kind === 'ink' && <span> · {item.action}</span>}
                  {item.replyToSec != null && <span> ↩ {stamp(item.replyToSec)}</span>}
                  {item.text && <><br/>{item.text}</>}
                  {item.elements?.map((element,n) => <span key={n}><br/>{element.text}</span>)}
                </p>;
              })}
            </details>}
          </details>
          {!connected && (connection === 'offline' || ready?.length === 0) && (
            <button onClick={() => { onRetry(); void detect(account.current.slice('simeet.pilot.'.length)); }}>
              {t('replay.write.connect')}
            </button>
          )}
          <fieldset hidden={!!approval || busy === 'open'} disabled={!!busy}>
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
                {connection === 'paired' ? (
                  <div className={s.options}>
                    <strong>{tr('Pilot connected', 'Pilot 已连接')}</strong>
                    <button
                      type="button"
                      onClick={() =>
                        void run('disconnect', async () => {
                          await local('disconnect', {}, grant.current);
                          remember('');
                        })
                      }
                    >
                      {tr('Disconnect', '断开连接')}
                    </button>
                  </div>
                ) : (
                  <>
                    <small>
                      {connection === 'checking'
                        ? tr('Checking local Pilot…', '正在检查本地 Pilot…')
                        : connection === 'offline'
                          ? tr(
                              'Pilot unavailable. Start the updated local Pilot and allow local network access, then try again.',
                              '请启动最新版本地 Pilot 并允许访问本地网络，然后重试。',
                            )
                          : tr(
                              'On first use, choose Allow and continue in the Pilot tab. This browser can reconnect for up to 7 days or until Pilot restarts.',
                              '首次使用时，请在 Pilot 标签页选择允许并继续。连接最多保留七天，重启 Pilot 后需重新授权。',
                            )}
                    </small>
                    <details
                      onToggle={(e) => {
                        if (!e.currentTarget.open) setCode('');
                      }}
                    >
                      <summary>{tr('Use a pairing code instead', '改用配对码')}</summary>
                      <label>
                        <a href={pilot} target="_blank" rel="noreferrer">
                          {tr('Get a single-use code ↗', '获取一次性配对码 ↗')}
                        </a>
                        <input
                          type="password"
                          autoComplete="off"
                          placeholder={tr('Paste pairing code', '粘贴配对码')}
                          value={code}
                          onChange={(e) => setCode(e.target.value.trim())}
                        />
                      </label>
                    </details>
                  </>
                )}
                <p>
                  {revise
                    ? tr(
                        'Starting shares the meeting evidence above, the current spec and new screenshots with Pilot X. If Chrome prompts you, sign in there. Review the evidence before writing and approve the draft before saving.',
                        '启动后将向 Pilot X 发送上述会议依据、现有规格和新截图。如有提示，请在 Chrome 登录。撰写前可审核依据，保存前需批准草稿。',
                      )
                    : tr(
                        'Starting shares the meeting evidence above and fresh screenshots with the selected assistant. Sign in directly in the new Chrome window.',
                        '打开产品将向所选助手发送上述会议依据和新截图。请在新 Chrome 窗口中直接登录。',
                      )}
                </p>
                <div className={s.options}>
                  <label>
                    {tr('Review with', '使用')}
                    <select value={route} onChange={(e) => setRoute(e.target.value)}>
                      <option value="" disabled>{t('replay.write.assistant')}</option>
                      {assistantIds.map(id => <option key={id} value={id} disabled={!ready?.some(r => r.route === id)}>
                        {assistantNames[id]}{ready?.some(r => r.route === id) ? '' : ' · ' + t('replay.write.offline')}
                      </option>)}
                      <option value="mcp" disabled={!ready?.some(r => r.mcp)}>Codex + EAD Pilot MCP</option>
                    </select>
                  </label>
                  <button
                    className={s.primary}
                    disabled={!route || !ready?.some(r => route === 'mcp' ? r.mcp : r.route === route)}
                    onClick={openProduct}
                  >
                    {revise
                      ? t('replay.write.improve')
                      : tr('Open Chrome and check SiMeet', '打开 Chrome 检查 SiMeet')}
                  </button>
                </div>
              </>
            ) : !draft ? (
              <>
                <p>
                  {revise
                    ? tr(
                        'Review the live screenshots and findings below. If Chrome asks you to sign in, finish signing in there and resume exploration.',
                        '请检查实时截图及发现。如需登录，请在 Chrome 中完成登录后继续探索。',
                      )
                    : tr(
                        'If Chrome asks you to sign in, finish there and resume the check. Review screenshots before writing.',
                        '如需登录，请在 Chrome 中完成登录并继续检查。撰写前请审阅截图。',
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
                  {!shots.length && !busy && (
                    <button
                      className={s.primary}
                      onClick={() => void run('explore', () => inspect(scope))}
                    >
                      {tr('Resume exploration', '继续探索')}
                    </button>
                  )}{' '}
                  <button disabled={!shots.length || shots.length >= 6} onClick={() => void capture()}>
                    {tr('Capture screen', '截取画面')}
                  </button>{' '}
                  <button
                    disabled={!shots.length || shots.length >= 6}
                    onClick={() => void capture(true)}
                  >
                    {tr('Explore with Pilot X', '让 Pilot X 探索')}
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
                      'Let Pilot X check one more screen before writing. You can review any new capture first.',
                      '撰写前让 Pilot X 再检查一个界面。新增截图需先审阅。',
                    )}
                  </label>
                )}
                <small>
                  {tr(
                    'Send the scope and remaining screenshots to Pilot X. Nothing is filed yet.',
                    '将范围及保留的截图发送至 Pilot X。此时不会提交到 ProjectOne。',
                  )}
                </small>
                <button
                  className={s.primary}
                  disabled={!shots.some(shot => verified.includes(shot.id)) || !scope.trim()}
                  onClick={() =>
                    void run('write', async () => {
                      if (investigate && shots.length < 6) {
                        const extra = await local('explore', {
                          shot: shots[shots.length - 1].id,
                          automatic: true,
                          scope,
                        });
                        setInvestigate(false);
                        if (extra.image) {
                          setShots((list) => [...list, extra]);
                          setScope((value) => value + '\n' + extra.finding);
                          setError(
                            tr(
                              'Pilot X found another screen. Check it and confirm the updated evidence.',
                              'Pilot X 发现了新界面。请检查并确认新增依据。',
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
                      setDraft(validateDraft(data.draft, brief.lines, shots.length, brief.existingSpec));
                    })
                  }
                >
                  {tr('Confirm and Write', '确认并撰写')}
                </button>
              </>
            ) : (
              <>
                {draft.termCorrections && <details>
                  <summary>{t('replay.write.corrected',{n:draft.termCorrections.length})}</summary>
                  {draft.termCorrections.map(pair=><p key={pair.before}>{pair.before} → {pair.after}</p>)}
                </details>}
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
                        'Approval shares the LiveDoc with recording viewers. Filing in P1 is optional.',
                        '批准后，录像观看者可查看这些场景。可另行提交至 ProjectOne。',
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
                  {tr('Approve and Save', '批准并保存')}
                </button>
              </>
            )}
          </fieldset>
        </>
      )}
      {approval && (
        <a className={s.primary} href={approval} target="_blank" rel="noreferrer">
          {t('replay.write.pilotAllow') + ' ↗'}
        </a>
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
              detect: tr('Checking local Pilot…', '正在检查本地 Pilot…'),
              pair: tr(
                'Waiting for approval in Pilot. Your review will start automatically.',
                '正在等待 Pilot 授权。批准后审阅将自动开始。',
              ),
              open: tr('Opening Chrome and reviewing evidence…', '正在打开 Chrome 并审阅依据…'),
              write: tr('Writing scenes and timing annotations…', '正在撰写场景和标注…'),
              save: tr('Saving approved spec…', '正在保存…'),
              explore: tr(
                'Exploring live features and capturing screenshots…',
                '正在探索实时功能并自动截屏…',
              ),
            } as Record<string, string>
          )[busy] || tr('Working…', '处理中…')}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {error && !brief && <button onClick={() => setAttempt(n => n + 1)}>{t('replay.write.retry')}</button>}
      <button disabled={saving} onClick={onCancel}>
        {tr('Cancel review', '取消审阅')}
      </button>
    </section>
  );
}
