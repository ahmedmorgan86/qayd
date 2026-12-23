// Background delivery: a long operation answers with a request id instead of holding the request open.
//
// Two rules decide the whole module. The first is that a retry is free: request_id is unique in the
// database, so a double click, a refreshed page or Render restarting the process mid-request cannot
// create a second job - the second submit finds the first one and returns it. That is idempotency at
// the level of the data, not a flag in the code that a restart can forget.
//
// The second is that a job that failed says why. `error` holds the real reason the work threw, not the
// word "failed", because the person waiting on the other end has nothing else to go on.
import crypto from 'node:crypto';
import { withConnection, setTenant, setPlatformListing } from './db.js';

const KINDS = new Set(['period_close', 'export_report', 'report_big', 'eta_submit']);

export class JobError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function newRequestId() {
  return crypto.randomUUID();
}

// The work itself. Each kind is one function; adding a fifth is one entry here and one handler.
const HANDLERS = new Map();

export function registerJob(kind, handler) {
  if (!KINDS.has(kind)) throw new JobError('unknown_kind', `Unknown job kind: ${kind}`);
  HANDLERS.set(kind, handler);
}

export async function submit(db, companyId, kind, payload = {}, { requestId = null, now = new Date() } = {}) {
  if (!KINDS.has(kind)) throw new JobError('unknown_kind', `Unknown job kind: ${kind}`);
  await setTenant(db, Number(companyId));
  const rid = requestId || newRequestId();
  const at = now.toISOString();
  // ON CONFLICT DO NOTHING plus the read below: a second submit with the same request id returns the
  // job that already exists instead of a second one, and it does not matter which of the two got in.
  await db.prepare(`INSERT INTO jobs (request_id, company_id, kind, payload, status, created_at)
                    VALUES (?, ?, ?, ?, 'queued', ?)
                    ON CONFLICT (request_id) DO NOTHING`)
    .run(rid, Number(companyId), kind, JSON.stringify(payload || {}), at);
  const row = await db.prepare('SELECT * FROM jobs WHERE request_id = ?').get(rid);
  if (Number(row.company_id) !== Number(companyId)) {
    // The same request id under another company is not a retry, it is a collision. Refuse rather
    // than hand back somebody else's job.
    throw new JobError('request_taken', 'That request id belongs to another company');
  }
  return { request_id: row.request_id, id: Number(row.id), status: row.status, kind: row.kind };
}

export async function status(db, companyId, requestId) {
  await setTenant(db, Number(companyId));
  const row = await db.prepare('SELECT * FROM jobs WHERE request_id = ? AND company_id = ?')
    .get(String(requestId), Number(companyId));
  if (!row) return null;
  return {
    request_id: row.request_id,
    kind: row.kind,
    status: row.status,
    result: row.result ? safeJson(row.result) : null,
    error: row.error || null,
    created_at: row.created_at,
    started_at: row.started_at,
    finished_at: row.finished_at,
  };
}

function safeJson(text) {
  try { return JSON.parse(text); } catch { return { raw: String(text) } }
}

// One unit of work for the worker: claim the oldest queued job, run it, record what happened. The
// claim is a single statement whose WHERE says 'queued', so two workers cannot both take it.
export async function runNext(db, { now = new Date() } = {}) {
  // The queue is a tenant table like every other, so the worker does not read across companies: it
  // asks which companies exist (the one listing the policy allows) and then takes one job at a time
  // inside a company's own scope. A queue row is a company's work, and it is read the way the
  // product reads everything else.
  const companyIds = await withConnection(db, async () => {
    await setPlatformListing(db, true);
    const rows = await db.prepare('SELECT id FROM companies ORDER BY id').all();
    return rows.map((r) => Number(r.id));
  });
  for (const companyId of companyIds) {
    const job = await withConnection(db, async () => {
      await setTenant(db, companyId);
      // The claim is one statement whose WHERE says 'queued', so two workers cannot both take it.
      const claim = await db.prepare(`UPDATE jobs SET status = 'running', started_at = ?, attempts = attempts + 1
                                      WHERE id = (SELECT id FROM jobs WHERE status = 'queued' AND company_id = ? ORDER BY id LIMIT 1)
                                        AND status = 'queued'`)
        .run(now.toISOString(), companyId);
      if (!Number(claim.changes)) return null;
      return await db.prepare("SELECT * FROM jobs WHERE company_id = ? AND status = 'running' ORDER BY started_at DESC, id DESC LIMIT 1").get(companyId);
    });
    if (!job) continue;
    const handler = HANDLERS.get(job.kind);
    try {
      if (!handler) throw new JobError('unknown_kind', `No handler is registered for ${job.kind}`);
      const out = await withConnection(db, async () => {
        await setTenant(db, companyId);
        return await handler({
          db, companyId, payload: job.payload ? safeJson(job.payload) : {}, job,
        });
      });
      await withConnection(db, async () => {
        await setTenant(db, companyId);
        return db.prepare("UPDATE jobs SET status = 'done', result = ?, error = NULL, finished_at = ? WHERE id = ?")
          .run(JSON.stringify(out == null ? {} : out), new Date().toISOString(), Number(job.id));
      });
      return { id: Number(job.id), status: 'done' };
    } catch (err) {
      // The real reason, not the word 'failed'. A DomainError carries a sentence for a person;
      // anything else carries its message, and a message-less throw still names its type.
      const why = String(
        (err && (err.message || err.code)) || (err && err.constructor && err.constructor.name) || 'unknown error',
      ).slice(0, 800);
      await withConnection(db, async () => {
        await setTenant(db, companyId);
        return db.prepare("UPDATE jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ?")
          .run(why, new Date().toISOString(), Number(job.id));
      });
      return { id: Number(job.id), status: 'failed', error: why };
    }
  }
  return null;
}

// The worker loop the server starts once. The timer does not keep the process alive, so a test that
// finishes early still exits.
export function startJobWorker(db, { intervalMs = 2000, onDone = null } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (let i = 0; i < 5; i += 1) {
        const done = await runNext(db);
        if (!done) break;
        if (onDone) { try { onDone(done); } catch { /* a listener must not stop the queue */ } }
      }
    } catch (err) {
      console.error('jobs: the queue tick failed:', String((err && err.message) || err).slice(0, 200));
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => { tick().catch(() => {}); }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  return { stop: () => clearInterval(timer), tick };
}
