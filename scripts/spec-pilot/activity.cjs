const css = require('node:fs').readFileSync(require('node:path').join(__dirname, 'wizard.css'), 'utf8');
const stages = ['preparing', 'writing', 'returning'];
const terminal = ['drafted', 'failed', 'cancelled'];

// The bridge runs a single compose at a time. Retain its latest state across
// the startup page and reloads. Only the matching host's main frame receives it.
function writingActivity({ app, session, ipcMain }, ports) {
  const windows = new Map();
  let run;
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

  function update({ host, phase, id, kind, improve, intro, recap }) {
    if (!['codex', 'claude'].includes(host) || !id) return;
    if (phase === 'preparing') {
      if (run?.id === id || !['summary','coding','testing','combined','recap','write'].includes(kind)) return;
      run = { host, id, kind, improve: !!improve, intro: !!intro, recap: !!recap,
        phase, step: 0, started: Date.now(), zh: app.getLocale().startsWith('zh') };
      app.emit('open-url', { preventDefault() {} }, 'pilotx://open/' + host);
      if (process.platform === 'darwin') app.focus({ steal: true });
    } else {
      if (run?.id !== id || run.host !== host || terminal.includes(run.phase)) return;
      const step = stages.indexOf(phase);
      if (terminal.includes(phase)) run.ended = Date.now();
      else if (step > run.step) run.step = step;
      else return;
      run.phase = phase;
    }
    publish();
  }
  function clear() {
    if (run && !run.ended) update({ ...run, phase: 'failed' });
  }
  return { update, clear };
}
module.exports = { writingActivity };
