// The pre-push check, in one command and with no pipe anywhere: the unit suite, then the UI
// gate against a real server that this script starts and stops.
//
// It exists because `npm test | tail` reports tail's exit code, and twice in round three a
// failing suite was committed behind exactly that pipe. A single command that owns both steps
// cannot be half-read: it exits with the first failure and prints it.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.VERIFY_PORT || 3311);
const BASE = `http://127.0.0.1:${PORT}`;
const db = path.join(mkdtempSync(path.join(tmpdir(), 'qayd-verify-')), 'gate.db');

function run(cmd, args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } });
    child.on('exit', (code, signal) => resolve(code === null ? 1 : code));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const r = await fetch(`${BASE}/pricing`);
      if (r.ok) return true;
    } catch { /* not up yet */ }
    await sleep(250);
  }
  return false;
}

console.log('verify: unit tests');
const tests = await run('npm', ['test']);
if (tests !== 0) {
  console.log(`verify: the unit tests failed (exit ${tests}). Nothing else ran.`);
  rmSync(path.dirname(db), { recursive: true, force: true });
  process.exit(tests);
}

console.log(`verify: starting the app on ${BASE}`);
const server = spawn('node', ['src/server.js'], {
  stdio: 'ignore',
  env: { ...process.env, QAYD_SEED: '1', PORT: String(PORT), QAYD_DB: db },
});
const up = await waitForServer();
if (!up) {
  server.kill('SIGTERM');
  rmSync(path.dirname(db), { recursive: true, force: true });
  console.log(`verify: the app did not answer on ${BASE}, so the gate was not run`);
  process.exit(1);
}

console.log('verify: the UI gate');
const gate = await run('node', ['scripts/gate-ui.mjs', BASE]);
server.kill('SIGTERM');
rmSync(path.dirname(db), { recursive: true, force: true });
if (gate !== 0) {
  console.log(`verify: the UI gate failed (exit ${gate}).`);
  process.exit(gate);
}
console.log('verify: tests and gate both green');
process.exit(0);
