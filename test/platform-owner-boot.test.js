// The boot reads QAYD_PLATFORM_OWNER_EMAIL once, and on Postgres that read used to run outside a
// connection: the service stopped with "query outside withConnection(): the tenant would be
// undefined" the moment the variable was set, and /platform and the by-hand backup stayed closed to
// everybody. A boot that dies on a variable is worse than a variable that does nothing.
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

test('the server boots and serves with the platform owner named in the environment', { timeout: 90000 }, async (t) => {
  if (!isPg) { t.skip('the rule that bites here is Postgres-only'); return; }
  const port = await freePort();
  // The suite runs with QAYD_SINGLE_CLIENT=1, which lets a statement run outside a connection. The
  // service does not run that way, and this check is about the service: the child gets the pool
  // behaviour, or the regression this test exists for would pass straight through it.
  const env = {
    ...process.env,
    PORT: String(port),
      QAYD_PLATFORM_OWNER_EMAIL: 'owner@qayd.example',
    QAYD_BACKUP_SCHEDULE: 'off',
    QAYD_BACKUP_WATCHDOG: 'off',
  };
  delete env.QAYD_SINGLE_CLIENT;
  const child = spawn(process.execPath, [path.join(process.cwd(), 'src/server.js')], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d.toString(); });
  child.stderr.on('data', (d) => { log += d.toString(); });
  try {
    let ready = false;
    for (let i = 0; i < 60 && !ready; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`);
        ready = res.status === 200;
        if (ready) {
          const body = await res.json();
          assert.equal(body.ok, true, `health answered ${JSON.stringify(body).slice(0, 200)}`);
        }
      } catch { /* not listening yet */ }
      if (child.exitCode !== null && child.exitCode !== 0) break;
    }
    assert.equal(child.exitCode, null, `the boot stopped with ${child.exitCode}: ${log.split('\n').filter(Boolean).slice(-4).join(' | ')}`);
    assert.ok(ready, `the server never answered health: ${log.split('\n').filter(Boolean).slice(-4).join(' | ')}`);
    assert.match(log, /platform owner:/, 'the boot said nothing about the owner it read');
  } finally {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
});
