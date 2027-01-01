// The original Pilot X entry owns single-instance handling and protocol routing.
const { app } = require('electron');
const path = require('node:path');
const { ports } = require('../../pilot-desktop/routing.cjs');
// Register in the isolated host partitions before main.cjs creates the first window.
app.whenReady().then(() => {
  if (!app.hasSingleInstanceLock()) return;
  for (const host of ['codex', 'claude']) {
    require('electron').session.fromPartition('persist:pilot-' + host).registerPreloadScript({
      type: 'frame', filePath: path.join(__dirname, 'wizard-preload.cjs'),
    });
  }
});
require('../../pilot-desktop/main.cjs');
if (app.hasSingleInstanceLock()) {
  app.whenReady().then(() => {
    const activity = require('./activity.cjs').writingActivity(require('electron'), ports);
    const stop = require('./desktop.cjs').supervise(path.resolve(__dirname, '../..'), undefined, activity);
    app.once('will-quit', stop);
  });
}
