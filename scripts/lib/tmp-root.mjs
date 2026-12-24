// A script that opens a browser leaves temporary directories behind in TMPDIR: Chrome makes its own
// .com.google.Chrome.* next to the profile, and the script's own mkdtemp directories sit beside it.
// Run from /tmp that is thousands of directories nobody owns - 16,488 of them, 3.2 GB, on 24 Dec.
//
// Importing this first gives the whole process one directory of its own, so everything it writes
// lands inside it and goes away when the process ends. The directory carries the qayd-run- prefix the
// test sweep already knows, which covers the case where the process is killed and cannot clean up.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (!process.env.QAYD_SHARED_TMP) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qayd-run-'));
  process.env.TMPDIR = root;
  process.env.TMP = root;
  process.env.TEMP = root;
  process.on('exit', () => {
    try {
      fs.rmSync(root, { recursive: true, force: true });
    } catch {
      // Already gone is the outcome we wanted.
    }
  });
}
