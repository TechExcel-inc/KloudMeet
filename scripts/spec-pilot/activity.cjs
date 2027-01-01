// A temporary, click-through status in the existing host window. Do not replace
// the user's project, conversation, drafts or selection with a meeting session.
function writingActivity({ app, BrowserWindow, session }) {
  let current, timer;
  const labels = app.getLocale().startsWith('zh')
    ? { writing: '正在改进会议文稿…', drafted: '草稿已发回 SiMeet', failed: '撰写失败，请返回 SiMeet 重试', cancelled: '已取消撰写' }
    : { writing: 'Improving AI Write…', drafted: 'Draft returned to SiMeet', failed: 'Couldn’t finish writing. Retry in SiMeet.', cancelled: 'Writing cancelled' };
  function clear() {
    clearTimeout(timer);
    current?.dispose();
    current = undefined;
  }
  function update(host, phase) {
    if (!['codex', 'claude'].includes(host) || !Object.hasOwn(labels, phase)) return;
    if (phase !== 'writing' && current?.host !== host) return;
    clear();
    if (phase === 'writing') {
      // Reuse the desktop's selection-only protocol handler, including restore and show.
      app.emit('open-url', { preventDefault() {} }, 'pilotx://open/' + host);
      if (process.platform === 'darwin') app.focus({ steal: true });
    }
    const partition = session.fromPartition('persist:pilot-' + host);
    const win = BrowserWindow.getAllWindows().find(w => w.webContents.session === partition);
    if (!win) return;
    const web = win.webContents;
    const color = phase === 'failed' ? '#ffb4ad' : phase === 'drafted' ? '#80e1c2' : '#d8d7ff';
    const text = 'SiMeet  ·  ' + (host === 'codex' ? 'Codex' : 'Claude Code') + '  ·  ' + labels[phase];
    // Only local constants are rendered. Never interpolate the job or IPC payload.
    const css = `body::after { content: ${JSON.stringify(text)}; position: fixed; z-index: 2147483647;
      pointer-events: none; top: 54px; left: 50%; transform: translateX(-50%);
      padding: 10px 18px; background: #232540; color: ${color}; font: 600 14px/20px system-ui;
      border: 1px solid #6869ac; box-shadow: 0 4px 18px #0004; border-radius: 24px; }`;
    let key;
    function show() {
      web.insertCSS(css).then(id => {
        if (current?.dispose === dispose) key = id;
        else if (!web.isDestroyed()) web.removeInsertedCSS(id).catch(() => {});
      }).catch(() => {});
    }
    function dispose() {
      web.off('did-finish-load', show);
      if (key && !web.isDestroyed()) web.removeInsertedCSS(key).catch(() => {});
    }
    current = { host, dispose };
    web.on('did-finish-load', show);
    if (!web.isLoadingMainFrame()) show();
    if (phase !== 'writing') timer = setTimeout(clear, 5500);
  }
  return { update, clear };
}
module.exports = { writingActivity };
