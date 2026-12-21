// A workflow file with a repeated key is not a workflow: GitHub rejects the whole file and creates a
// run with zero jobs, so the gate that protects main stops existing and nothing says so. That happened
// on 22 Dec - `runs-on` and `timeout-minutes` appeared twice in one job - and every YAML reader on the
// machine accepted it, PyYAML included: it keeps the last value and moves on.
//
// So the check is a parser that refuses a repeated key, run over every workflow in the repository, and
// held here against a file that really has one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const run = promisify(execFile);
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const script = path.join(root, 'scripts', 'check-workflows.py');

async function pythonAvailable() {
  try {
    await run('python3', ['--version'], { timeout: 10000 });
    return true;
  } catch {
    return false;
  }
}

test('every workflow in the repository has no repeated key', { timeout: 60000 }, async (t) => {
  if (!(await pythonAvailable())) { t.skip('python3 is not on this machine'); return; }
  const { stdout } = await run('python3', [script], { cwd: root, timeout: 30000 });
  assert.match(stdout, /no duplicate keys/, `the check did not run: ${stdout}`);
});

test('a file that repeats a key is refused, with the line', { timeout: 60000 }, async (t) => {
  if (!(await pythonAvailable())) { t.skip('python3 is not on this machine'); return; }
  const file = path.join(os.tmpdir(), `qayd-workflow-dup-${Date.now()}.yml`);
  fs.writeFileSync(file, [
    'jobs:',
    '  build:',
    '    runs-on: ubuntu-24.04',
    '    timeout-minutes: 10',
    '    runs-on: ubuntu-24.04',
    '    steps:',
    '      - run: |',
    '          echo "not a key"',
    '          echo "still not a key"',
    '',
  ].join('\n'));
  try {
    await assert.rejects(
      () => run('python3', [script, file], { cwd: root, timeout: 30000 }),
      (err) => {
        assert.match(String(err.stderr), /duplicate key "runs-on"/, `the duplicate was not named: ${err.stderr}`);
        assert.match(String(err.stderr), /:5:/, 'the line number was not reported');
        assert.doesNotMatch(String(err.stderr), /echo/, 'a line inside a shell block was read as a key');
        return true;
      },
      'a workflow with a repeated key was accepted',
    );
  } finally {
    fs.rmSync(file, { force: true });
  }
});
