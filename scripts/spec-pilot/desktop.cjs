// Pilot X owns one loopback writing service for all its windows. No credentials or
// meeting data travel via the custom URL or the service's command line.
const { fork } = require('node:child_process');
const { existsSync } = require('node:fs');
const { homedir } = require('node:os');
const path = require('node:path');

function supervise(root, start = fork, activity) {
  const env = {
    ...process.env, EAD_PILOT_ROOT: root, SIMEET_DESKTOP_ACTIVATION: activity ? '1' : '0',
    PATH: [path.join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':'),
  };
  delete env.NODE_OPTIONS;
  delete env.ELECTRON_RUN_AS_NODE;
  const execPath = ['/opt/homebrew/bin/node', '/usr/local/bin/node'].find(p => existsSync(p)) || 'node';
  let child, timer, stopped = false, failures = 0;
  activity?.onStop?.(id => {
    if (stopped || !child?.connected) return false;
    child.send({ type: 'stopWriting', id }, error => { if (error) activity.stopFailed(id); });
    return true;
  });
  function launch() {
    if (stopped) return;
    child = start(path.join(__dirname, 'server.mjs'), [], {
      execPath, execArgv: [], cwd: root, env, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    const current = child;
    child.on('message', msg => {
      if (stopped || current !== child) return;
      if (msg === 'listening') failures = 0;
      if (msg?.type === 'writing') activity?.update(msg);
    });
    function restart() {
      if (child !== current) return;
      child = undefined;
      activity?.clear();
      // An existing standalone service may already own the port. Leave it and its jobs alone.
      if (!stopped) timer = setTimeout(launch, Math.min(30000, 1000 * 2 ** failures++)).unref();
    }
    // IPC may be disconnected before the process exits. Do not wait for a stdio close.
    child.once('exit', restart);
    child.once('error', () => { if (!current.pid) restart(); });
  }
  launch();
  return () => {
    stopped = true;
    activity?.clear();
    clearTimeout(timer);
    if (child?.connected) child.disconnect();
  };
}
module.exports = { supervise };
