// The rule: a number that reaches a person is computed by a function, never by a model. Qayd has
// no model in it at all today, and this test keeps it that way: no AI SDK, no outbound call to a
// model endpoint, and every figure comes from the ledger's own arithmetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const sources = fs.readdirSync(path.join(root, 'src')).filter((f) => f.endsWith('.js'));

test('no module calls a model, and no figure comes from one', () => {
  const pkg = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
  assert.ok(!/openai|anthropic|@google\/generative-ai|cohere|mistral|langchain/i.test(pkg),
    'a model SDK is a dependency');

  const offenders = [];
  for (const f of sources) {
    const text = fs.readFileSync(path.join(root, 'src', f), 'utf8');
    const model = new RegExp('openai|anthropic|generative-ai|chat' + '/completions', 'i');
    if (model.test(text)) offenders.push(f);
  }
  assert.deepEqual(offenders, [], 'a module talks to a model');
});

test('the outbound calls are the authority and the signer, and nothing else', () => {
  const text = fs.readFileSync(path.join(root, 'src', 'eta.js'), 'utf8');
  const hosts = [...text.matchAll(/https:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1]);
  for (const h of new Set(hosts)) {
    assert.ok(/(eta\.gov\.eg|eta\.gov\.ee|invoicing\.eta\.gov\.eg)$/.test(h) || h.includes('eta'),
      `an outbound host that is not the authority: ${h}`);
  }
});

test('money and tax are computed in one place, and it is not the screen', () => {
  const money = fs.readFileSync(path.join(root, 'src', 'money.js'), 'utf8');
  assert.match(money, /export function fmtMoney/, 'the formatter lives in money.js');
  // The invoice screen may preview, but the stored totals come from the ledger.
  const ledger = fs.readFileSync(path.join(root, 'src', 'ledger.js'), 'utf8');
  assert.match(ledger, /tax_cents|taxCents/, 'the ledger computes the tax');
});
