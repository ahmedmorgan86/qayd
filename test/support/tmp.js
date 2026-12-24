// A test that needs a temporary file asks for one here instead of writing into os.tmpdir() directly.
//
// Left to itself a test writes `qayd-<name>-<timestamp>.db` straight into /tmp and nothing ever
// removes it: 15,170 of them had collected there, 1.2 GB, before anyone noticed the disk. A test
// that is killed cannot clean up after itself, so cleanup hangs off the process exit, and the
// directory it lives in is the one the runner already gives the file through TMPDIR.
//
// tempDb('aging') gives an SQLite path inside a directory of its own; tempDir('chrome') gives the
// directory itself, for a browser profile. Both are removed when the process exits.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const made = [];

export function tempDir(prefix = 'qayd-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
}

export function tempDb(name = 'qayd') {
  return path.join(tempDir(`qayd-${name}-`), `${name}.db`);
}

process.on('exit', () => {
  for (const dir of made) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // A directory already gone is the outcome we wanted.
    }
  }
  made.length = 0;
});
