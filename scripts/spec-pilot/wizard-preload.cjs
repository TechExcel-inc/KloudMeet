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

  function open() {
    lastView = document.body.dataset.view;
    document.body.setAttribute('data-simeet-wizard', '');
    agent.click();
    resume.hidden = true;
  }
  function minimize() {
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
    heading.textContent = run.improve ? t('Improve AI Write','改进 AI 文稿') : title;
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
    events.replaceChildren(...log.map(line => node('li', line)));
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
