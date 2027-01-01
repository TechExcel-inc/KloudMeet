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
  const events = node('ol');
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
  panel.append(bar, badge, events, note, card, back);
  sessions.append(pin);
  sessions.prepend(resume);
  chat.append(panel);
  resume.hidden = true;

  // Use the existing workspace for manual browser tests. Never navigate based
  // on a model suggestion or replace an existing product tab.
  const pane = el('verification');
  const tabs = node('div', '', 'sm-tabs');
  const board = node('div', '', 'sm-board');
  const player = node('div', '', 'sm-player');
  const observations = node('p', '', 'sm-observation');
  const feedback = node('details', '', 'sm-feedback');
  const summary = node('summary');
  const notes = node('textarea');
  const copy = node('button');
  const meter = node('progress');
  const focus = node('aside', '', 'sm-focus');
  const record = node('button');
  const test = node('p');
  const topic = node('b');
  focus.append(node('small'),topic,test,record);
  focus.hidden = true;
  panel.insertBefore(focus, back);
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
  feedback.append(summary, notes, copy);
  notes.rows = 3;
  notes.oninput = () => { copy.disabled = !notes.value.trim(); copy.textContent = t('Copy for Improve AI Write','复制到改进 AI 文稿'); };
  copy.onclick = async () => {
    notes.select();
    try {
      await navigator.clipboard.writeText(notes.value);
      copy.textContent = t('Copied','已复制');
    } catch {
      copy.textContent = t('Press ⌘C to copy','按 ⌘C 复制');
    }
  };
  pane?.prepend(tabs, board, player);
  pane?.append(feedback);
  panel.insertBefore(meter, card);
  function select(name) {
    mode = name;
    if (pane) pane.dataset.sm = name;
    buttons.forEach((b,i) => b.setAttribute('aria-pressed', String(name === modes[i])));
    focus.hidden = name !== 'story' || !topic.textContent;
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
      if (!pane?.querySelector('.verification-address')) el('verification-new')?.click();
      const field = pane?.querySelector('.verification-address input');
      if (field && !field.value && current.preview?.siMeet) {
        field.value = 'https://meet.kloud.cn/';
        field.form.requestSubmit();
      } else if (field && !field.value) field.focus();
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
      focus.hidden = mode !== 'story';
      focus.firstChild.textContent = t('SCENE REVIEW','分镜检查');
      topic.textContent = item.title;
      test.textContent = item.references === 0 ? t('No matching transcript citation. Verify the wording against the recording before sharing.', '未匹配到转录引用。分享前请对照录音核实措辞。')
        : item.flow?.length ? t('Compare the proposed steps with the live product. Check for missing steps or incorrect button names.', '请对照实时产品，检查流程是否缺少步骤或按钮名称有误。')
        : item.visual === 'screen' || item.presenter === 'window' ? t('Check that the presenter leaves the important controls and text visible.', '检查数字人是否遮挡了重要控件或文字。')
        : item.visual === 'recording' ? t('Check that the footage matches the speaker and lines up with the narration.', '检查原始视频中的发言人与旁白是否一致。')
        : index === items.length-1 && info.recap ? t('Check that the recap separates confirmed actions from open questions.', '确认总结区分了已经确认的行动和待定的问题。')
        : t('Listen for pacing and verify names and key terms against the meeting.', '请试听语速，核对会议中的人名与关键词。');
      record.textContent = t('Add review note','添加检查记录');
      record.onclick = () => {
        feedback.open = true;
        notes.value += (notes.value ? '\n' : '') + item.title + ' — ';
        notes.oninput();
        notes.focus();
      };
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

  function studio(run, fresh, log) {
    const info = run.preview;
    const topics = info?.sections;
    buttons[0].textContent = t('Storyboard','分镜');
    buttons[1].textContent = t('Live product','实时产品');
    buttons[2].textContent = t('AI Play','AI 回放');
    buttons[2].disabled = !run.canPreview;
    if (fresh) {
      scene = 0;
      topic.textContent = '';
      notes.value = '';
      notes.oninput();
      feedback.open = false;
      productOpened = false;
      select('story');
    }
    if (fresh || run.phase === 'writing' || run.phase === 'returning' || !stage.children.length) storyboard(info);
    summary.textContent = t('Review notes','改进建议');
    notes.placeholder = t('What should change in the next revision? Copy your notes into Other improvements.','记录改进建议，复制到“其他改进”中。');
    notes.setAttribute('aria-label',summary.textContent);
    if (run.phase === 'writing' && info?.areas.includes('visuals')) {
      log.push(t('Requested shared screens for visual evidence and diagrams for workflows. The storyboard will appear when the draft arrives.', '已请求使用共享画面展示依据，使用流程图说明操作。草稿完成后将显示分镜。'));
    }
    if (info?.lines) log.splice(1,0,t('Prepared ' + info.lines + ' transcript lines for source checks.', '已准备 ' + info.lines + ' 条转录内容用于核对。'));
    if (info?.features) log.splice(2,0,t('Included ' + info.features + ' product features for terminology and workflow context.',
      '已提供 ' + info.features + ' 项产品功能作为术语和流程参考。'));
    if (topics?.length) {
      const missing = topics.filter(s=>!s.references).length;
      const visuals = topics.filter(s=>s.visual || s.flow.length).length;
      const pos = log.findIndex(v => v.startsWith(t('Checked','已检查')));
      log.splice(pos < 0 ? log.length : pos, 1,
        t('Drafted ' + topics.length + ' topics. ' + (missing ? missing + ' need a source check in the storyboard.' : 'Every topic cites a supplied transcript line.'),
          '已撰写 ' + topics.length + ' 个主题。' + (missing ? missing + ' 个需在分镜中核对来源。' : '每个主题都引用了已有转录内容。')),
        ...(visuals ? [t('Proposed visuals for ' + visuals + ' topics. Review the scene order on the right.', '已为 ' + visuals + ' 个主题建议了画面。请在右侧检查顺序。')] : []));
    }
    const progress = run.progress;
    meter.hidden = run.phase !== 'rendering' || !progress?.total;
    if (!meter.hidden) {
      meter.max = progress.total;
      meter.value = progress.done;
      meter.setAttribute('aria-label',t('Presenter scenes saved','已保存的数字人场景'));
      const left = progress.total - progress.done;
      note.textContent = t(progress.done + ' presenter ' + (progress.done === 1 ? 'scene saved' : 'scenes saved') + ' · ' + left + ' remaining. ' +
        'HD video can take several minutes. You can preview the narration now.', '已保存 ' + progress.done + ' 个数字人场景，还剩 ' + left + ' 个。高清视频可能需要数分钟，可先预览旁白。');
    }
    if (run.ended && !run.canPreview && mode === 'play') select('story');
    if (run.phase === 'ready' && mode === 'play') {
      observations.textContent = t('Replay ready. Reopen AI Play to refresh the final video.','回放已就绪。重新打开 AI 回放以刷新最终视频。');
    }
  }

  function open() {
    lastView = document.body.dataset.view;
    document.body.setAttribute('data-simeet-wizard', '');
    agent.click();
    resume.hidden = true;
  }
  function minimize() {
    if (mode === 'play') select('story');
    document.body.removeAttribute('data-simeet-wizard');
    resume.hidden = false;
  }
  back.onclick = () => {
    minimize();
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
    current = run;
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
      unconfirmed: t('Check SiMeet','请查看 SiMeet'), cancelled: t('Cancelled','已取消') }[run.phase];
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
    const log = [t('Received the writing request from SiMeet.','已收到 SiMeet 的撰写请求。')];
    if (run.step >= 1) log.push(writer + (run.improve ? t(' started revising the draft.',' 已开始改进文稿。') : t(' started writing.',' 已开始撰写。')));
    if (run.step >= 2) log.push(t('Checked the draft for written sections.','已检查文稿章节。'));
    if (finished || run.step >= 3) log.push(t('Sent the draft to SiMeet.','已将文稿发回 SiMeet。'));
    if (run.step >= 4 || ready) log.push(t('SiMeet prepared the narration.','SiMeet 已准备好旁白。'));
    if (ready && run.step >= 4) log.push(t('Presenter video is ready.','数字人视频已就绪。'));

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
      cancelled: t('The request was cancelled in SiMeet.','请求已在 SiMeet 中取消。'),
    }[run.phase];
    studio(run, fresh, log);
    events.replaceChildren(...log.map(line => node('li', line)));
    if (fresh) panel.scrollTop = 0;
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
