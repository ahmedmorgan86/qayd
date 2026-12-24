import './lib/tmp-root.mjs';
// The banks screen with the reconciliation bridge, photographed on a database built for the
// picture: a deposit the bank has seen, a cheque it has not, a month signed off, and then a posting
// dated back into it so the "books changed since" warning is real rather than staged in the markup.
// Two widths, two languages. Every claim in the output is measured off the rendered page.
import puppeteer from 'puppeteer-core';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-bank-shot-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const { setTenant } = await import('../src/db.js');
const L = await import('../src/ledger.js');
const BK = await import('../src/banks.js');
const { ACCOUNTS } = await import('../src/accounts.js');

const form = (f) => {
  const b = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) b.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b.toString(), redirect: 'manual' };
};
await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة النيل', email: 'shot@qayd.example', password: 'a-long-password', plan: 'growth' }));
const companyId = Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id);
await setTenant(db, companyId);
const bank = await BK.addBankAccount(db, companyId, { code: 'CIB-1', name_ar: 'البنك التجاري الدولي', name_en: 'CIB', account_code: ACCOUNTS.banks });
const period = '2026-12';
await L.postEntry(db, companyId, {
  date: '2026-12-04', memo: 'تحصيل من شركة النور',
  lines: [
    { account_code: ACCOUNTS.banks, debit_cents: 250000, description: 'تحصيل من شركة النور' },
    { account_code: ACCOUNTS.ar, credit_cents: 250000, description: 'تحصيل من شركة النور' },
  ],
}, 'shot');
const cheque = await L.postEntry(db, companyId, {
  date: '2026-12-18', memo: 'شيك إيجار المكتب',
  lines: [
    { account_code: ACCOUNTS.admin, debit_cents: 60000, description: 'إيجار ديسمبر' },
    { account_code: ACCOUNTS.banks, credit_cents: 60000, description: 'شيك ١٢٤٥٦' },
  ],
}, 'shot');
// The deposit is on the statement; the cheque is not.
const deposit = (await BK.reconMovements(db, companyId, bank.id, period)).lines.find((l) => l.debit > 0);
await BK.tickItem(db, companyId, { bank_account_id: bank.id, period, entry_id: deposit.entry_id, line_no: deposit.line_no, ticked: true }, 'shot');
await BK.reconcile(db, companyId, { bank_account_id: bank.id, period, statement_cents: 250000, note: 'شيك 600.00 لسه ما اتحصّلش' }, 'shot');
// And then a bank charge posted late, dated back into the month that was signed off.
await L.postEntry(db, companyId, {
  date: '2026-12-15', memo: 'مصاريف بنك',
  lines: [
    { account_code: ACCOUNTS.admin, debit_cents: 10000, description: 'مصاريف إدارة حساب' },
    { account_code: ACCOUNTS.banks, credit_cents: 10000, description: 'مصاريف إدارة حساب' },
  ],
}, 'shot');

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
for (const lang of ['ar', 'en']) {
  for (const w of [1280, 390]) {
    await p.setViewport({ width: w, height: 1600 });
    await p.goto(`${base}/lang/${lang}?next=${encodeURIComponent('/signin')}`, { waitUntil: 'networkidle0' });
    await p.goto(`${base}/signin`, { waitUntil: 'networkidle0' });
    await p.type('input[name=email]', 'shot@qayd.example');
    await p.type('input[name=password]', 'a-long-password');
    await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle0' }), p.click('button[type=submit]')]);
    await p.goto(`${base}/banks?period=${period}&acct=${bank.id}`, { waitUntil: 'networkidle0' });
    const info = await p.evaluate(() => {
      const flat = document.body.innerText.replace(/\s+/g, ' ');
      const bridge = [...document.querySelectorAll('.card')].find((c) => /مطابقة رصيد الكشف|statement balance should be/i.test(c.innerText));
      const rows = bridge ? [...bridge.querySelectorAll('tr')].map((tr) => tr.innerText.replace(/\s+/g, ' ').trim()) : [];
      const recCard = [...document.querySelectorAll('.card')].find((c) => /^التسويات|^Reconciliations/.test(c.innerText.trim()));
      return {
        dir: document.documentElement.dir,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        bridgeRows: rows,
        stalePill: /الدفاتر اتغيرت بعده|Books changed since/.test(flat),
        explainedPill: /مفسَّر|Explained/.test(flat),
        recRow: recCard ? (recCard.querySelector('tbody tr') || {}).innerText?.replace(/\s+/g, ' ').trim() : '',
      };
    });
    await p.evaluate(() => {
      const card = [...document.querySelectorAll('.card')].find((c) => /مطابقة رصيد الكشف|statement balance should be/i.test(c.innerText));
      if (card) card.scrollIntoView({ block: 'start' });
    });
    await new Promise((r) => setTimeout(r, 1200));
    const file = `/downloads/qayd-bank-bridge-${lang}-${w}.png`;
    await p.screenshot({ path: file });
    console.log(lang, w, JSON.stringify(info), file);
  }
}
await b.close();
mod.server.close();
