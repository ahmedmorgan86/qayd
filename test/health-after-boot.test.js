// The assertion that was missing, and the reason CI stayed green while production could not serve:
// nothing ever asked /api/health whether the boot succeeded. The Postgres suite loads the schema as
// the owner, so every table exists, the server starts, and the numbered migrations still fail as the
// app role - and every test passed because none of them read the health answer.
//
// This boots the real server against a database shaped like production (schema applied by the owner,
// the app connecting as a role that may not create anything) and asks for a 200 with blocking none.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';

const url = process.env.DATABASE_URL || '';
const isPg = /^postgres(ql)?:\/\//.test(url);

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

test('the boot ends with a health answer that is 200 and not blocking', { timeout: 90000 }, async (t) => {
  if (!isPg) { t.skip('a production-shaped database is a Postgres question'); return; }
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(process.cwd(), 'src/server.js')], {
    env: { ...process.env, PORT: String(port), QAYD_DB: path.join('/tmp', `qayd-health-${Date.now()}.db`) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d.toString(); });
  child.stderr.on('data', (d) => { log += d.toString(); });
  const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)));

  try {
    let answer = null;
    let status = 0;
    for (let i = 0; i < 60; i += 1) {
      if (child.exitCode !== null) break;
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`);
        status = res.status;
        answer = await res.json();
        break;
      } catch { await new Promise((r) => setTimeout(r, 250)); }
    }
    if (!answer) {
      const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r('still running'), 1000))]);
      assert.fail(`the server never answered /api/health (exit ${code}). Log:\n${log.slice(-1200)}`);
    }
    assert.equal(status, 200, `health answered ${status}: ${JSON.stringify(answer)}\nLog:\n${log.slice(-800)}`);
    assert.equal(answer.blocking, 'none', `health is blocking: ${JSON.stringify(answer.missing_schema_objects)}`);
  } finally {
    child.kill('SIGKILL');
  }
});
