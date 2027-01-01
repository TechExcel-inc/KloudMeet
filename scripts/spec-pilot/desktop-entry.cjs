// The original Pilot X entry owns single-instance handling and protocol routing.
const { app } = require('electron');
const path = require('node:path');
require('../../pilot-desktop/main.cjs');
if (app.hasSingleInstanceLock()) {
  app.whenReady().then(() => {
    const activity = require('./activity.cjs').writingActivity(require('electron'));
    const stop = require('./desktop.cjs').supervise(path.resolve(__dirname, '../..'), undefined, activity);
    app.once('will-quit', stop);
  });
}
