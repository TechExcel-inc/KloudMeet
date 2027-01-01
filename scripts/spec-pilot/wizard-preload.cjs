// Sandboxed preload. Keep the workflow separate from repo optimization and
// let the existing Agent view own its splitters, chat, drafts and browser.
const { ipcRenderer } = require('electron');

function install() {
  const el = id => document.getElementById(id);
  const agent = el('view-agent'), sessions = el('sessions-panel'), chat = el('chat-panel');
  if (!agent || !sessions || !chat) return;
  function node(tag, text, cls) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (cls) element.className = cls;
    return element;
  }
  const pin = node('section', '', 'opt-pin sm-pin');
  const panel = node('section', '', 'sm-wizard');
  const resume = node('button', '', 'sm-resume');
  const back = node('button');
  const clock = node('time');
  const heading = node('h2');
  const status = node('strong');
  const steps = node('div', '', 'opt-stages');
  const note = node('p');
  const badge = node('small');
  const bar = node('div', '', 'sm-heading');
  let current, timer, lastView;
  panel.setAttribute('aria-label', 'SiMeet AI Write');
  status.setAttribute('role', 'status');
  bar.append(status, clock);
  pin.append(node('small', 'SIMEET  ·  AI WRITE'), heading, steps);
  const card = node('button', '', 'sm-playback');
  const caption = node('span');
  const action = node('b');
  const icon = node('span', '▶');
  icon.setAttribute('aria-hidden', 'true');
  card.append(icon, caption, action);
  card.hidden = true;
  card.onclick = () => {
    if (current?.phase === 'ready') ipcRenderer.send('simeet:play', current.id);
  };
  ipcRenderer.on('simeet:openFailed', (_event, id) => {
    if (current?.id === id) note.textContent = current.zh ? '请返回 SiMeet 打开回放。' : 'Return to SiMeet to open this replay.';
  });

  sessions.append(pin);
  sessions.prepend(resume);

  resume.hidden = true;

  // Use the existing workspace for manual browser tests. Never navigate based
  // on a model suggestion or replace an existing product tab.
  const pane = el('verification');
  const tabs = node('div', '', 'sm-tabs');
  const board = node('div', '', 'sm-board');
  const player = node('div', '', 'sm-player');
  const observations = node('p', '', 'sm-observation');
  const feedback = node('section', '', 'sm-feedback');
  const summary = node('strong');
  const suggest = node('button');
  const confirmReview = node('button');
  const meter = node('progress');
  const stop = node('button', '', 'sm-stop');
  const stopInfo = node('p');
  const keep = node('button');
  const actions = node('section', '', 'sm-actions');
  const subject = node('b');
  const test = node('p');
  const request = node('article', '', 'message user');
  const reply = node('article', '', 'message assistant');
  const checks = node('details', '', 'sm-checks');
  const checkTitle = node('summary');
  const details = node('div');
  checks.append(checkTitle, details);
  const result = node('section', '', 'sm-result');
  const preview = node('button', '', 'sm-preview');
  const reviewed = node('p', '', 'sm-reviewed');
  const scroll = el('conversation-scroll');
  const input = el('chat-input');
  let confirmed = false, stopPending = false, stopStep, waiting = false;
  pin.append(bar, meter, note, actions);
  actions.append(stopInfo, keep, stop, back);
  panel.append(request, reply, checks, result, preview, card, reviewed);
  const contextHint = node('small', '', 'sm-context');
  el('chat-form').prepend(contextHint);
  scroll.prepend(panel);
  feedback.append(summary, suggest, confirmReview);
  const stage = node('div', '', 'sm-stage');
  const scenes = node('div', '', 'sm-scenes');
  const t = (en, zh) => current?.zh ? zh : en;
  const modes = ['story','product','play'];
  let frame, mode, scene = 0, productOpened = false;
  const buttons = modes.map(name => {
    const button = node('button');
    button.onclick = () => select(name);
    return button;
  });
  tabs.append(...buttons);
  board.append(stage, scenes);
  pane.prepend(tabs, board, player);
  pane.append(feedback);
  const checkProduct = node('button', '', 'sm-check-product');
  const report = node('div', '', 'sm-report');
  report.setAttribute('role','status');
  checks.after(report);
  tabs.append(checkProduct);
  checkProduct.onclick = () => {
    if (!current.recording || mode !== 'product' || !chat.dataset.smChat) return;
    checkProduct.disabled = true;
    report.textContent = t('Checking the live recording and writing controls…','正在检查录制内容和文稿操作…');
    document.dispatchEvent(new Event('simeet-check'));
  };
  document.addEventListener('simeet-checked', () => {
    checkProduct.disabled = false;
    const rows = JSON.parse(chat.dataset.smResults || '[]');
    report.replaceChildren(node('b',t('Live product checks','实时产品检查')));
    if (!rows.length) report.append(node('p',t('No results. Check access to the meeting and try again.','暂无结果。请检查会议访问权限，然后重试。')));
    for (const row of rows) {
      const label = row.status === 'passed' ? t('Passed','通过') : row.status === 'failed' ? t('Failed','未通过') : t('Unverified','未验证');
      report.append(node('p',label + ' · ' + row.label, 'sm-' + row.status));
    }
    if (rows.length) report.append(node('button', t('Discuss findings','讨论检查结果')));
    const discuss = report.querySelector('button');
    if (discuss) discuss.onclick = () => {
      if (input.readOnly) return;
      input.value += (input.value ? '\n' : '') + t('Review these live checks and suggest improvements.','请根据以下实时检查结果提出改进建议。') +
        '\n' + rows.map(row=>row.status+' · '+row.label).join('\n');
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.focus();
    };
  });
  preview.onclick = () => select('play');
  function review() {
    const ready = current.phase === 'ready' || current.phase === 'drafted';
    summary.textContent = confirmed ? t('Reviewed in Pilot X','已在 Pilot X 审阅') : t('Review outcome','审阅结果');
    confirmReview.textContent = confirmed ? t('✓ Confirmed','✓ 已确认') : t('✓ Confirm','✓ 确认');
    confirmReview.disabled = !ready || confirmed;
    confirmReview.title = ready ? t('Mark this result reviewed for this session','在本次会话中标记为已审阅') : t('Available when the result is ready','结果就绪后可确认');
    suggest.textContent = t('Suggest change','提出改进');
    suggest.title = t('Draft a message in chat. Apply changes separately in SiMeet.','在对话中起草建议。在 SiMeet 中另行应用修改。');
    reviewed.textContent = confirmed ? t('You confirmed this result in Pilot X.','你已在 Pilot X 确认此结果。') : '';
  }
  confirmReview.onclick = () => { confirmed = true; review(); };
  suggest.onclick = () => {
    if (chat.dataset.smChat !== chat.dataset.smRequest || input.readOnly) return;
    const target = mode === 'story' && subject.textContent ? subject.textContent
      : mode === 'play' ? t('the replay','回放') : t('the meeting summary','会议总结');
    const prompt = t('Suggest a revision to ' + target + ' for Improve AI Write. ',
      '请为“' + target + '”提出可用于改进 AI 文稿的修改建议。');
    input.value += (input.value ? '\n' : '') + prompt;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.focus();
    confirmed = false;
    review();
  };
  function stopControls() {
    const active = chat.hasAttribute('data-turn-active') && chat.dataset.smChat === chat.dataset.smRequest;
    stop.hidden = !!current.ended && !active;
    stop.disabled = stopPending;
    const submitted = current.step >= 2;
    if (stop.hidden || stopStep !== submitted) stopInfo.hidden = true;
    stopStep = submitted;
    keep.hidden = stopInfo.hidden || stopPending;
    keep.textContent = t('Keep running','继续运行');
    stop.textContent = stopPending ? t('Stopping…','正在停止…') : stopInfo.hidden
      ? t('Stop current session','停止当前会话') : t('Stop now','确认停止');
    stopInfo.textContent = current.ended ? t('Stop this chat turn?','停止本轮对话？')
      : submitted ? t('Stop this Pilot session? SiMeet will continue work already submitted.','停止本次 Pilot 会话？SiMeet 会继续已提交的任务。')
      : t('Stop writing and any active chat turn for this meeting?','停止此次撰写和当前会议的对话？');
  }
  keep.onclick = () => { stopInfo.hidden = true; stopControls(); };
  stop.onclick = () => {
    if (stopInfo.hidden) { stopInfo.hidden = false; stopControls(); return; }
    if (chat.hasAttribute('data-turn-active') && chat.dataset.smChat === chat.dataset.smRequest) el('chat-stop').click();
    stopInfo.hidden = true;
    if (!current.ended) {
      stopPending = true;
      ipcRenderer.send('simeet:stop', current.id);
    }
    stopControls();
  };
  new MutationObserver(() => { if (current) stopControls(); })
    .observe(chat,{attributes:true,attributeFilter:['data-turn-active']});
  ipcRenderer.on('simeet:stopFailed', (_event,id) => {
    if (current?.id !== id) return;
    stopPending = false;
    note.textContent = t('Could not stop the session. Try again.','无法停止会话，请重试。');
    stopControls();
  });
  function select(name) {
    mode = name;
    checkProduct.hidden = name !== 'product' || !current.recording;
    checkProduct.textContent = t('Run checks','运行检查');
    if (pane) pane.dataset.sm = name;
    buttons.forEach((b,i) => b.setAttribute('aria-pressed', String(name === modes[i])));

    if (name !== 'play') {
      player.replaceChildren();
      frame = null;
    } else {
      frame = null;
      observations.textContent = t('Opening AI Play…','正在打开 AI 回放…');
      player.replaceChildren(observations);
      ipcRenderer.send('simeet:preview', current.id);
    }
    if (name === 'product' && !productOpened) {
      const target = 'https://meet.kloud.cn/' + (/^[\w-]{1,128}$/.test(current.recording || '') ? 'recordings/' + current.recording : '');
      const activeInput = () => pane.querySelector('.verification-body:not([hidden]) .verification-address input');
      const existing = Array.from(pane.querySelectorAll('.verification-address input')).find(field => field.value === target);
      if (existing) {
        el(existing.closest('.verification-body').getAttribute('aria-labelledby'))?.click();
      } else {
        if (!activeInput() || activeInput().value) el('verification-new')?.click();
        const field = activeInput();
        if (field && !field.value) {
          field.value = target;
          field.form.requestSubmit();
        }
      }
      productOpened = true;
    }
  }
  ipcRenderer.on('simeet:frame', (_event, id, url) => {
    if (current?.id !== id || mode !== 'play' || frame || !url.startsWith('https://meet.kloud.cn/recordings/')) return;
    frame = node('iframe');
    frame.title = 'SiMeet AI Play';
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', 'allow-same-origin allow-scripts allow-forms');
    frame.allowFullscreen = true;
    frame.src = url;
    observations.textContent = t('If sign-in is required, open the replay in your browser.','如需登录，请在浏览器中打开回放。');
    player.replaceChildren(frame, observations);
  });
  window.addEventListener('message', event => {
    if (!frame || event.source !== frame.contentWindow || event.origin !== 'https://meet.kloud.cn' ||
        event.data?.type !== 'simeet:player') return;
    const state = new Map([
      ['loaded', t('Replay loaded. Press play to check timing and narration.','回放已加载。点击播放以检查节奏与旁白。')],
      ['playing', t('Narration started. Check the visuals and flag anything to improve.','旁白已开始。检查画面并记录改进建议。')],
      ['error', t('Audio failed to load. Retry playback in SiMeet.','音频加载失败。请在 SiMeet 中重试。')],
      ['unavailable', t('Check access in your signed-in browser.','请在已登录的浏览器中检查权限。')],
    ]).get(event.data.state);
    if (state) observations.textContent = state;
  });

  function storyboard(info) {
    const topics = info?.sections || [];
    scenes.replaceChildren();
    if (!topics.length) {
      result.replaceChildren();
      chat.dataset.smContext = JSON.stringify({ areas: info.areas });
      stage.replaceChildren(node('small', t('WRITING BRIEF','撰写要求')),
        node('h2', heading.textContent), node('p', badge.textContent));
      const labels = { speakers:t('Speaker review','发言人核对'), terms:t('Transcription','转录校正'), visuals:t('Illustrations','插图'),
        product:t('Product context','产品信息'), avatarIntro:t('Presenter opening','数字人开场'), avatarClosing:t('Presenter recap','数字人总结'), other:t('Custom edits','自定义修改') };
      for (const key of info?.areas || []) scenes.append(node('span', labels[key], 'sm-tag'));
      return;
    }
    const items = [...topics];
    if (info.intro) items.unshift({title:t('Meeting introduction','会议开场'), excerpt:info.intro, presenter:'half'});
    if (info.recap) items.push({title:t('Closing recap','会议总结'), excerpt:[info.recap,info.next].filter(Boolean).join(' '), presenter:'half'});
    const visual = { screen:t('Shared screen','共享画面'), recording:t('Speaker footage','发言人视频'), workflow:t('Workflow','流程图'),
      window:t('Floating presenter','悬浮数字人'), half:t('Half screen','半屏数字人'), full:t('Full screen','全屏数字人') };
    function show(index) {
      scene = index;
      const item = items[index];
      subject.textContent = item.title;
      chat.dataset.smContext = JSON.stringify({selected: item.title, scenes: items}).slice(0,48000);
      test.textContent = item.references === 0 ? t('No matching transcript citation. Verify the wording against the recording before sharing.', '未匹配到转录引用。分享前请对照录音核实措辞。')
        : item.flow?.length ? t('Compare the proposed steps with the live product. Check for missing steps or incorrect button names.', '请对照实时产品，检查流程是否缺少步骤或按钮名称有误。')
        : item.visual === 'screen' || item.presenter === 'window' ? t('Check that the presenter leaves the important controls and text visible.', '检查数字人是否遮挡了重要控件或文字。')
        : item.visual === 'recording' ? t('Check that the footage matches the speaker and lines up with the narration.', '检查原始视频中的发言人与旁白是否一致。')
        : index === items.length-1 && info.recap ? t('Check that the recap separates confirmed actions from open questions.', '确认总结区分了已经确认的行动和待定的问题。')
        : t('Listen for pacing and verify names and key terms against the meeting.', '请试听语速，核对会议中的人名与关键词。');
      const quote = node('blockquote');
      quote.append(subject, node('p', item.excerpt));
      if (item.flow?.length) quote.append(node('small', item.flow.join(' → ')));
      const jump = node('button', t('View storyboard →','查看分镜 →'));
      jump.onclick = () => select('story');
      result.replaceChildren(node('small', t('DRAFT EXCERPT','文稿节选') + '  ·  ' + (index + 1) + ' / ' + items.length),quote,test,jump);
      const label = [visual[item.visual],visual[item.presenter]].filter(Boolean).join('  ·  ');
      stage.replaceChildren(node('small', t('DRAFT','草稿') + '   ' + (index + 1) + ' / ' + items.length + (label ? '    ·    ' + label : '')),
        node('h2',item.title), node('p',item.excerpt));
      if (item.flow?.length) {
        const diagram = node('div', '', 'sm-flow');
        item.flow.forEach(step => diagram.append(node('span',step)));
        stage.append(diagram);
      }
      Array.from(scenes.children).forEach((b,i)=>b.setAttribute('aria-current',String(i===index)));
    }
    items.forEach((item,i)=>{
      const b = node('button');
      b.append(node('small',String(i+1).padStart(2,'0')),node('span',item.title));
      if (item.references === 0) b.append(node('small', t('Check source','核对来源')));
      b.onclick = () => show(i);
      scenes.append(b);
    });
    show(Math.min(scene,items.length-1));
  }

  function studio(run, fresh, title, writer) {
    const info = run.preview || {lines:0, features:0};
    const topics = info.sections || [];
    buttons[0].textContent = t('Storyboard','分镜');
    buttons[1].textContent = t('Live product','实时产品');
    buttons[2].textContent = t('AI Play','AI 回放');
    buttons[2].disabled = !run.canPreview;
    if (fresh) {
      scene = 0;
      report.replaceChildren();
      checkProduct.disabled = false;
      chat.dataset.smRecording = run.recording || '';
      delete chat.dataset.smResults;
      subject.textContent = '';
      confirmed = stopPending = productOpened = false;
      stopInfo.hidden = true;
      checks.open = false;
      chat.dataset.smRequest = 'writing-' + run.id;
      chat.dataset.smTitle = badge.textContent;
      chat.dataset.smPlaceholder = t('Ask ' + writer + ' or suggest a change…','询问 ' + writer + ' 或提出修改…');
    }
    contextHint.textContent = topics.length ? t('Draft excerpts included · Apply edits in SiMeet','附带文稿节选 · 在 SiMeet 应用修改')
      : t('Discuss the brief while the draft is in progress','在撰写过程中讨论文稿要求');
    const scope = {speakers:t('speaker names','发言人姓名'), terms:t('transcription','转录'), visuals:t('topic illustrations','主题插图'),
      product:t('product workflows','产品流程'), avatarIntro:t('presenter opening','数字人开场'), avatarClosing:t('closing recap','结尾总结'), other:t('custom edits','其他改进')};
    const areas = (info.areas||[]).map(k=>scope[k]).filter(Boolean).join(t(', ','、'));
    request.textContent = [heading.textContent + ' · ' + title, areas].filter(Boolean).join('\n');
    const missing = topics.filter(s=>!s.references);
    reply.textContent = topics.length
      ? t('I grouped the draft into ' + topics.length + ' topics. ' + (missing.length ? 'Review the uncited topics before sharing.' : 'Each topic cites a supplied transcript line.'),
        '文稿分为 ' + topics.length + ' 个主题。' + (missing.length ? '分享前请核对缺少引用的主题。' : '每个主题都引用了已有转录内容。'))
      : run.ended ? note.textContent : t('I’ll use the meeting evidence to distinguish decisions from open questions. You can explore the product alongside the draft.',
        '我会根据会议内容区分已确定的决定和待解决的问题。你可以同时浏览实际产品。');
    checkTitle.textContent = topics.length ? t('Transcript references','转录引用') : t('Meeting context','会议资料');
    details.replaceChildren(node('p',t(info.lines + ' transcript lines · ' + info.features + ' product features',
      info.lines + ' 条转录 · ' + info.features + ' 项产品功能')));
    if (topics.length) {
      details.append(node('p',t('Matched line numbers only. Review the wording against the meeting.', '仅核对了引用行号，仍需根据会议核实内容。')));
      topics.forEach((s,i) => {
        const b = node('button', (s.references ? '✓ ' : '? ') + s.title);
        b.onclick = () => { select('story'); scenes.children[i + Number(!!info.intro)]?.click(); };
        details.append(b);
      });
    }
    if (fresh || run.phase === 'writing' || run.phase === 'returning' || !stage.children.length) storyboard(info);
    const progress = run.progress;
    meter.hidden = run.phase !== 'rendering' || !progress?.total;
    if (!meter.hidden) {
      meter.max = progress.total;
      meter.value = progress.done;
      meter.setAttribute('aria-label',t('Presenter video progress','数字人视频进度'));
      note.textContent = t('Preparing presenter video · ' + Math.round(progress.done/progress.total*100) + '%',
        '正在制作数字人视频 · ' + Math.round(progress.done/progress.total*100) + '%');
    }
    preview.hidden = !run.canPreview;
    preview.textContent = run.phase === 'ready' ? t('▶  Play replay','▶  播放回放') : t('▶  Preview narration','▶  试听旁白');
    if (run.ended && !run.canPreview && mode === 'play') select('story');
    if (run.phase === 'ready' && mode === 'play') {
      observations.textContent = t('Replay ready. Reopen AI Play to refresh the final video.','回放已就绪。重新打开 AI 回放以刷新最终视频。');
    }
    review();
    stopControls();
  }

  function open() {
    if (!current || document.body.hasAttribute('data-simeet-wizard')) return;
    lastView = document.body.dataset.view;
    document.dispatchEvent(new Event('simeet-chat-open'));
    if (chat.dataset.smChat !== chat.dataset.smRequest) {
      waiting = true;
      resume.hidden = false;
      resume.title = t('Finish the active turn to open the meeting chat.','结束当前对话后打开会议。');
      return;
    }
    waiting = false;
    checkProduct.disabled = false;
    document.body.setAttribute('data-simeet-wizard', '');
    agent.click();
    select(productOpened ? mode : 'product');
    resume.hidden = true;
    scroll.scrollTop = 0;
    stopControls();
  }
  function hide() {
    if (mode === 'play') select('product');
    stopInfo.hidden = true;
    document.body.removeAttribute('data-simeet-wizard');
    resume.hidden = false;
    waiting = false;
  }
  function minimize() {
    if (chat.dataset.smChat) document.dispatchEvent(new Event('simeet-chat-close'));
    else hide();
  }
  document.addEventListener('simeet-chat-ready', () => { if (waiting) open(); });
  document.addEventListener('simeet-chat-closed', hide);
  back.onclick = () => {
    minimize();
    if (chat.dataset.smChat) return;
    if (lastView === 'pilot') el('view-pilot')?.click();
    if (lastView === 'p1') el('p1-switch')?.click();
  };
  resume.onclick = open;
  document.addEventListener('simeet-spec-start', () => { if (current) minimize(); });
  document.addEventListener('companion-view-change', () => {
    if (current && document.body.dataset.view !== 'agent') minimize();
  });

  ipcRenderer.on('simeet:writing', (_event, run) => {
    const fresh = current?.id !== run.id;
    if (fresh && current) minimize();
    current = run;
    if (run.ended) { stopPending = false; stopInfo.hidden = true; }
    const t = (en, zh) => run.zh ? zh : en;
    const title = {
      summary: t('Meeting summary','会议总结'), recap: t('Meeting recap','会议回顾'),
      coding: t('Coding spec','开发规格'), testing: t('Testing spec','测试规格'),
      combined: t('Coding & testing spec','开发与测试规格'), write: 'AI Write',
    }[run.kind];
    const writer = run.host === 'codex' ? 'Codex' : 'Claude Code';
    const labels = [t('Prepare context','准备会议资料'), run.improve ? t('Revise draft','改进文稿') : t('Write draft','撰写文稿'),
      t('Send to SiMeet','发回 SiMeet')];
    if (run.step >= 3) labels.push(t('Prepare replay','准备回放'));
    if (run.step >= 4) labels.push(t('Create presenter video','生成数字人视频'));
    const ready = run.phase === 'ready';
    const finished = ready || run.phase === 'drafted';
    card.hidden = !ready;
    caption.textContent = title;
    action.textContent = t('Open AI Play in SiMeet ↗','在 SiMeet 中打开 AI 回放 ↗');
    const outcome = { drafted: t('Draft sent','文稿已发送'), failed: t('Writing failed','撰写失败'),
      ready: t('Ready to play','回放已就绪'), incomplete: t('Presenter video incomplete','数字人视频未完成'),
      unconfirmed: t('Check SiMeet','请查看 SiMeet'), cancelled: t('Stopped','已停止') }[run.phase];
    heading.textContent = run.improve ? t('Improve AI Write','改进 AI 文稿') : t('New AI Write','新建 AI 文稿');
    status.textContent = outcome || t('Running','运行中');
    resume.textContent = heading.textContent + ' · ' + status.textContent;
    badge.textContent = title + '  ·  ' + writer;
    panel.dataset.phase = run.phase;
    pin.dataset.phase = run.phase;
    steps.replaceChildren(...labels.map((label, i) => {
      const done = finished || i < run.step;
      const active = !done && i === run.step;
      const row = node('span', (done ? '✓  ' : (i + 1) + '  ') + label, done ? 'done' : active ? 'current' : '');
      if (active) row.setAttribute('aria-current', 'step');
      return row;
    }));
    const parts = [run.intro && t('avatar introduction','数字人开场'), run.recap && t('avatar recap','数字人总结')].filter(Boolean);
    note.textContent = {
      preparing: t('Preparing the meeting context…','正在准备会议资料…'),
      writing: parts.length ? t('Requested scripts for the ', '已请求撰写') + parts.join(t(' and ', '和')) + t('.', '脚本。') : t('Waiting for the draft…','正在等待文稿…'),
      returning: t('Sending the draft to SiMeet…','正在发回 SiMeet…'),
      drafted: t('Return to SiMeet to review the result.','请返回 SiMeet 查看结果。'),
      saving: t('SiMeet is preparing the replay…','SiMeet 正在准备回放…'),
      rendering: t('SiMeet is creating the presenter video…','SiMeet 正在生成数字人视频…'),
      ready: '',
      incomplete: t('Open Improve AI Write in SiMeet to check the presenters.','请在 SiMeet 的改进 AI 文稿中检查数字人。'),
      unconfirmed: t('Could not confirm playback. Check the meeting in SiMeet.','无法确认回放状态，请在 SiMeet 中查看会议。'),
      failed: t('Could not finish this revision. Check the meeting in SiMeet.','未能完成本次修改，请在 SiMeet 中查看会议。'),
      cancelled: run.step >= 2 ? t('Pilot stopped. Submitted work continues in SiMeet.','Pilot 已停止。已提交的工作在 SiMeet 中继续。') : t('Writing stopped.','撰写已停止。'),
    }[run.phase];
    studio(run, fresh, title, writer);
    back.textContent = run.ended ? t('Back to workspace','返回工作区') : t('Run in background','在后台运行');
    clearInterval(timer);
    function tick() {
      const seconds = Math.max(0, Math.floor(((run.ended || Date.now()) - run.started) / 1000));
      clock.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    }
    tick();
    if (!run.ended) timer = setInterval(tick, 1000);
    if (fresh) {
      // Do not displace an unrelated live run or its input controls.
      if (document.body.matches('[data-optimizing],[data-spec-starting],[data-spec-running]') || chat.hasAttribute('data-turn-active') || chat.querySelector('.opt-setup')) minimize();
      else open();
    }
  });
  ipcRenderer.send('simeet:ready');
}

if (process.isMainFrame && /^http:\/\/127\.0\.0\.1:\d+$/.test(location.origin)) {
  window.addEventListener('DOMContentLoaded', install, { once: true });
}
