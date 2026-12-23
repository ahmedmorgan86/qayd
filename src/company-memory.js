// One small readable file per company: who it is, the settings that matter, and the notes a person
// wrote down. It is a reference a human opens, not a second database - the books stay in their
// tables - and it holds no money at all: no balance, no total, no ledger state, only the shape of
// the company and what somebody chose to write about it.
//
// Only the keys named in PUBLISHED are printed. That is the whole safety of this file: a secret that
// is added to company_settings tomorrow (an API secret, a mailbox password) cannot appear here by
// accident, because appearing here means being listed above.
import fs from 'node:fs';
import path from 'node:path';
import { getCompany, getSetting, setSetting } from './ledger.js';

export const NOTES_KEY = 'memory_notes';
export const MEMORY_DIR = process.env.QAYD_MEMORY_DIR || path.join('memory', 'companies');

// What a reader of the file needs to know about the company, in the order they would ask it.
const PUBLISHED = [
  ['currency', 'Currency'],
  ['vat_registered', 'VAT registered'],
  ['eta_env', 'ETA environment'],
  ['chart_version', 'Chart version'],
];

export function memoryPath(companyId, dir = MEMORY_DIR) {
  return path.join(dir, `${Number(companyId)}.md`);
}

// The file's text. Pure, so the shape is decided in one place and a test can read it without a disk.
export function renderMemory({ company, settings = {}, notes = '', updated = new Date() }) {
  const name = (company && (company.name_ar || company.name_en)) || `Company ${company && company.id}`;
  const lines = [
    '---',
    `id: ${Number(company && company.id) || 0}`,
    `name: ${name}`,
    `updated: ${new Date(updated).toISOString()}`,
    '---',
    '',
    `# ${name}`,
  ];
  if (company && company.rin) lines.push('', `RIN ${company.rin}`);
  const printed = PUBLISHED.filter(([key]) => settings[key] != null && String(settings[key]) !== '');
  lines.push('', '## Settings');
  if (!printed.length) lines.push('_nothing set yet_');
  for (const [key, label] of printed) lines.push(`- ${label}: ${String(settings[key])}`);
  lines.push('', '## Notes');
  const body = String(notes || '').trim();
  lines.push(body || '_no notes yet_');
  return `${lines.join('\n')}\n`;
}

// What goes into the file: the published settings only, read one by one so nothing else is in scope.
export async function memoryInput(db, companyId) {
  const company = await getCompany(db, companyId);
  const settings = {};
  for (const [key] of PUBLISHED) settings[key] = await getSetting(db, companyId, key, '');
  const notes = await getSetting(db, companyId, NOTES_KEY, '');
  return { company, settings, notes };
}

export async function writeCompanyMemory(db, companyId, { dir = MEMORY_DIR, now = new Date() } = {}) {
  const input = await memoryInput(db, companyId);
  const text = renderMemory({ ...input, updated: now });
  const file = memoryPath(companyId, dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return { path: file, text };
}

export async function readCompanyMemory(companyId, { dir = MEMORY_DIR } = {}) {
  const file = memoryPath(companyId, dir);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

// Saving notes rewrites the file in the same breath, so the file a person reads is never older than
// what they typed. A failure to write the file is reported, not swallowed: the notes are saved either
// way, but a caller that says "saved" while the reference is stale is lying.
export async function setMemoryNotes(db, companyId, notes, { dir = MEMORY_DIR, now = new Date() } = {}) {
  await setSetting(db, companyId, NOTES_KEY, String(notes == null ? '' : notes).slice(0, 4000));
  return await writeCompanyMemory(db, companyId, { dir, now });
}
