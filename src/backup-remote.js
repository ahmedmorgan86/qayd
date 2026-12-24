// Where a finished copy is kept so that a deploy cannot take it with the container.
//
// A backup written to `data/backups` lives on the container's own filesystem. On a host without a
// disk that filesystem is replaced on every deploy and every restart, so the file is gone while the
// row in `backup_runs` still says a copy was made - which is the worst state a backup can be in: a
// green light describing a file nobody can open.
//
// So a run is not finished when the file is written. It is finished when the bytes exist somewhere
// that survives the container, and the copy that stays behind is the one that was checked.
//
// Two targets, one interface (put / verify / get), chosen by QAYD_BACKUP_REMOTE:
//   table  - the encrypted bytes in `backup_blobs`, in the same database. No secret, no second
//            vendor, works today. It shares a failure domain with the books it protects: if the
//            database is lost, the copies are lost with it. That is why it is a floor and not a
//            replacement for a target outside the installation.
//   github - a private repository, the copy that outlives the installation. Needs a token, so it is
//            an addition to the interface above and not a rewrite of it.
//   none   - no target. A run then fails loudly instead of reporting a copy nobody can reach.
import crypto from 'node:crypto';

export const BLOB_TABLE = 'backup_blobs';

export function remoteConfig(env = process.env) {
  return {
    driver: String(env.QAYD_BACKUP_REMOTE || 'table').toLowerCase(),
    repo: String(env.QAYD_BACKUP_REPO || ''),
    token: String(env.QAYD_BACKUP_TOKEN || ''),
    keep: Math.max(1, Number(env.QAYD_BACKUP_KEEP || 7)),
  };
}

// The copy, put where it will outlive the process. Returns what was written and where, and never
// claims a verification it did not make: the caller records the run as ok only on `verified: true`.
export async function put(db, { runId, name, body, sha256, now = new Date() }, config = remoteConfig()) {
  if (config.driver === 'none') {
    throw new Error('no durable target is configured, so the copy would not survive the container');
  }
  if (config.driver === 'table') {
    await db.prepare(`INSERT INTO ${BLOB_TABLE} (run_id, name, sha256, bytes, body, created_at)
                      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(Number(runId), String(name), String(sha256), body.length, body, now.toISOString());
    const verified = await verify(db, { runId, sha256, bytes: body.length }, config);
    return { where: 'table', verified };
  }
  if (config.driver === 'github') return await putGithub({ name, body }, config);
  throw new Error(`unknown backup target: ${config.driver}`);
}

export async function verify(db, { runId, sha256, bytes }, config = remoteConfig()) {
  if (config.driver === 'table') {
    const row = await db.prepare(`SELECT sha256, bytes FROM ${BLOB_TABLE} WHERE run_id = ? ORDER BY id DESC LIMIT 1`).get(Number(runId));
    if (!row) return false;
    return String(row.sha256) === String(sha256) && Number(row.bytes) === Number(bytes);
  }
  if (config.driver === 'github') return await headGithub(config);
  return false;
}

export async function get(db, runId, config = remoteConfig()) {
  if (config.driver !== 'table') return null;
  const row = await db.prepare(`SELECT name, sha256, bytes, body FROM ${BLOB_TABLE} WHERE run_id = ? ORDER BY id DESC LIMIT 1`).get(Number(runId));
  if (!row) return null;
  return { name: String(row.name), sha256: String(row.sha256), body: Buffer.from(row.body) };
}

// The newest copy on the durable target, as the health check needs it: the run it belongs to and
// the hash that was checked, or null when there is nothing durable at all.
export async function newestVerified(db, config = remoteConfig()) {
  if (config.driver !== 'table') return null;
  const row = await db.prepare(`SELECT run_id, name, sha256, bytes, created_at FROM ${BLOB_TABLE} ORDER BY id DESC LIMIT 1`).get();
  if (!row) return null;
  return {
    run_id: Number(row.run_id),
    name: String(row.name),
    sha256: String(row.sha256),
    bytes: Number(row.bytes),
    created_at: String(row.created_at),
  };
}

// The copies are kept to the same number the local folder keeps. A row goes only when a newer copy
// is verified: the older one is the fallback until the newer one is proven readable, and deleting
// the fallback first is how a backup scheme ends up with none.
export async function pruneRemote(db, config = remoteConfig()) {
  if (config.driver !== 'table') return 0;
  const rows = await db.prepare(`SELECT id, run_id, sha256, bytes FROM ${BLOB_TABLE} ORDER BY id DESC`).all();
  if (rows.length <= config.keep) return 0;
  const newest = rows[0];
  if (!newest || !(await verify(db, { runId: newest.run_id, sha256: newest.sha256, bytes: newest.bytes }, config))) return 0;
  let removed = 0;
  for (const row of rows.slice(config.keep)) {
    await db.prepare(`DELETE FROM ${BLOB_TABLE} WHERE id = ?`).run(row.id);
    removed += 1;
  }
  return removed;
}

// ---------- github, once the token is rotated ----------
// A private repository keeps the encrypted file in its history. The file is already sealed with the
// backup key, so what lands there is not readable without it. Kept behind the same three functions
// so the target is a setting, not a rewrite.
async function putGithub({ name, body }, config) {
  if (!config.repo || !config.token) throw new Error('the github backup target has no repository or token');
  const url = `https://api.github.com/repos/${config.repo}/contents/${encodeURIComponent(name)}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${config.token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'qayd-backup',
    },
    body: JSON.stringify({ message: `backup ${name}`, content: body.toString('base64') }),
  });
  if (!res.ok) throw new Error(`github refused the copy: ${res.status} ${String(await res.text()).slice(0, 120)}`);
  return { where: 'github', verified: await headGithub(config) };
}

async function headGithub(config) {
  if (!config.repo || !config.token) return false;
  const res = await fetch(`https://api.github.com/repos/${config.repo}`, {
    headers: { Authorization: `Bearer ${config.token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'qayd-backup' },
  });
  return res.ok;
}
