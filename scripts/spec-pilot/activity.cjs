const css = require('node:fs').readFileSync(require('node:path').join(__dirname, 'wizard.css'), 'utf8');
const stages = ['preparing', 'writing', 'returning', 'saving', 'rendering'];
const terminal = ['drafted', 'failed', 'cancelled', 'ready', 'incomplete', 'unconfirmed'];

// The bridge runs a single compose at a time. Retain its latest state across
// the startup page and reloads. Only the matching host's main frame receives it.
function writingActivity({ app, session, ipcMain, shell }, ports) {
  const windows = new Map();
  let run, playbackUrl;
  // Never accept a URL from a renderer. Only the owning desktop window can open its completed run.
  ipcMain.on('simeet:play', ({ sender, senderFrame }, id) => {
    if (!playbackUrl || run?.id !== id || run.phase !== 'ready' || sender !== windows.get(run.host) ||
        senderFrame !== sender.mainFrame) return;
    void shell.openExternal(playbackUrl).catch(() => sender.send('simeet:openFailed', id));
  });
  ipcMain.on('simeet:preview', ({ sender, senderFrame }, id) => {
    if (run?.id !== id || !['rendering','ready'].includes(run.phase) || !playbackUrl?.startsWith('https://meet.kloud.cn/') ||
        sender !== windows.get(run.host) || senderFrame !== sender.mainFrame) return;
    sender.send('simeet:frame', id, playbackUrl + '&view=playback');
  });
  let stop;
  function stopFailed(id) {
    if (run?.id === id && !run.ended) windows.get(run.host)?.send('simeet:stopFailed', id);
  }
  ipcMain.on('simeet:stop', ({ sender, senderFrame }, id) => {
    if (!run || id !== run.id || run.ended || sender !== windows.get(run.host) || senderFrame !== sender.mainFrame) return;
    if (!stop?.(id)) stopFailed(id);
  });
  function publish() {
    const web = windows.get(run.host);
    if (web && !web.isDestroyed()) web.send('simeet:writing', run);
  }
  ipcMain.on('simeet:ready', async ({ sender, senderFrame }) => {
    if (!senderFrame || senderFrame !== sender.mainFrame) return;
    const host = ['codex', 'claude'].find(name =>
      sender.session === session.fromPartition('persist:pilot-' + name) &&
      senderFrame.url.startsWith('http://127.0.0.1:' + ports[name] + '/'));
    if (!host) return;
    try { await sender.insertCSS(css); } catch { return; }
    if (sender.isDestroyed() || sender.mainFrame !== senderFrame) return;
    windows.set(host, sender);
    sender.once('did-navigate', () => {
      if (windows.get(host) === sender) windows.delete(host);
    });
    if (run?.host === host) publish();
  });

  function update({ host, phase, id, kind, improve, intro, recap, playback, preview, progress, recording, summary }) {
    if (!['codex', 'claude'].includes(host) || !id) return;
    if (phase === 'preparing') {
      if (run?.id === id || !['summary','coding','testing','combined','recap','write'].includes(kind)) return;
      playbackUrl = undefined;
      run = { host, id, kind, improve: !!improve, intro: !!intro, recap: !!recap,
        phase, preview, recording, step: 0, started: Date.now(), zh: app.getLocale().startsWith('zh') };
      app.emit('open-url', { preventDefault() {} }, 'pilotx://open/' + host);
      if (process.platform === 'darwin') app.focus({ steal: true });
    } else {
      if (run?.id !== id || run.host !== host || terminal.includes(run.phase)) return;
      if (phase === 'summary') {
        if (host !== 'codex' || run.step > 1 || typeof summary !== 'string' || !summary.trim()) return;
        const summaries = run.summaries ||= [];
        const text = summary.slice(0, 8000);
        if (summaries.at(-1) === text || summaries.length >= 16) return;
        summaries.push(text);
        return publish();
      }
      if (phase === 'ready' || (phase === 'rendering' && playback)) {
        if (run.step < 3 || typeof playback !== 'string' ||
            !/^(?:https:\/\/meet\.kloud\.cn|http:\/\/(?:localhost|127\.0\.0\.1):3201)\/recordings\/[\w-]{1,128}\?write=(?:legacy-(?:3|5|10|20)|[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12})$/.test(playback)) return;
        playbackUrl = playback;
        run.canPreview = playback.startsWith('https://meet.kloud.cn/');
      }
      const step = stages.indexOf(phase);
      if (preview && step > run.step) run.preview = preview;
      const valid = progress && Number.isInteger(progress.done) && Number.isInteger(progress.total) &&
        progress.done >= 0 && progress.done <= progress.total && progress.total <= 50;
      if (valid && ['rendering','ready'].includes(phase)) {
        if (run.phase === phase && run.progress?.done === progress.done && run.progress?.stage === progress.stage) return;
        run.progress = { done: progress.done, total: progress.total, stage: progress.stage };
        if (run.phase === phase) return publish();
      }
      if (terminal.includes(phase)) {
        run.ended = Date.now();
        if (phase !== 'ready') run.canPreview = false;
      }
      else if (step > run.step) run.step = step;
      else return;
      run.phase = phase;
    }
    publish();
  }
  function clear() {
    if (run && !run.ended) update({ ...run, phase: 'failed' });
  }
  return { update, clear, onStop(handler) { stop = handler; }, stopFailed };
}
module.exports = { writingActivity };
