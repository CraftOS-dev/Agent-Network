// Agent Network: start four fresh copies of this app, run the end-to-end check, stop them.
//
//   node tests/run.cjs            run the check
//   node tests/run.cjs --keep     leave the four copies running afterwards (for a look in a browser)
//   node tests/run.cjs --demo     fill four copies with a small lived-in network and leave them running
//
// Each copy gets its own empty data folder under the system temp folder, so
// nothing here touches the app's real data or any installed app.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const demo = process.argv.includes('--demo');
const keep = demo || process.argv.includes('--keep');
const ports = { HUB: 18090, A: 18091, C: 18092, B: 18093 };
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-network-test-'));
const children = [];

function stopAll() {
  for (const child of children) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else { try { process.kill(-child.pid); } catch (_e) { try { child.kill(); } catch (_e2) {} } }
  }
}

async function healthy(port) {
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch('http://127.0.0.1:' + port + '/api/_a2app');
      if (res.ok) return true;
    } catch (_e) {}
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

(async () => {
  for (const [name, port] of Object.entries(ports)) {
    const log = fs.openSync(path.join(base, name + '.log'), 'w');
    const child = spawn(process.execPath, ['pb-serve.mjs'], {
      cwd: root,
      // Every copy is offered the test's own hosting copy as its always-online network.
      env: Object.assign({}, process.env, { PORT: String(port), A2APP_DATA_DIR: path.join(base, 'data_' + name), AGENT_NETWORK_DEFAULT: 'http://127.0.0.1:' + ports.HUB }),
      stdio: ['ignore', log, log],
      detached: process.platform !== 'win32',
    });
    children.push(child);
    if (!(await healthy(port))) throw new Error('copy ' + name + ' did not start; see ' + path.join(base, name + '.log'));
  }
  console.log('four copies up: ' + JSON.stringify(ports) + '  (data and logs in ' + base + ')');

  const test = spawnSync(process.execPath, [path.join(__dirname, demo ? 'demo.cjs' : 'network.test.cjs'), path.join(root, '.agent-token')], {
    stdio: 'inherit',
    env: Object.assign({}, process.env, { NET_HUB_PORT: String(ports.HUB), NET_A_PORT: String(ports.A), NET_B_PORT: String(ports.B), NET_C_PORT: String(ports.C) }),
  });
  if (keep) {
    // Stay up with the copies; stopping this command stops them.
    console.log('left running. Stop this command to stop the four copies.');
    const end = () => { stopAll(); process.exit(0); };
    process.on('SIGINT', end);
    process.on('SIGTERM', end);
    setInterval(() => {}, 1 << 30);
    return;
  }
  stopAll();
  process.exit(test.status === null ? 1 : test.status);
})().catch((err) => {
  console.error(String(err && err.message ? err.message : err));
  stopAll();
  process.exit(2);
});
