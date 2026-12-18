// The cashier screen is one inline script. If it does not parse, the cart does nothing and the
// invoice button never enables, so the script is parsed here the way the browser parses it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { posBody } from '../src/pages-pos.js';

const html = posBody({
  lang: 'ar',
  items: [{ id: 1, code: 'A', name_ar: 'صنف', name_en: 'Item', unit: 'EA', unit_price_cents: 1000, tax_code_id: 1, track_stock: 1 }],
  partners: [{ id: 1, name_ar: 'عميل' }],
  branches: [{ id: 1, name_ar: 'فرع' }],
  taxCodes: [{ id: 1, code: 'VAT14', rate_bp: 1400 }],
  today: '2026-12-18',
  lastSale: null,
});

const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

test('the cashier screen has a script, and it parses', () => {
  assert.ok(scripts.length > 0, 'the page carries its script');
  for (const src of scripts) {
    assert.doesNotThrow(() => new Function(src), 'the inline script must parse');
  }
});

test('the payment button is wired to the customer field', () => {
  const src = scripts.join('\n');
  assert.match(src, /addEventListener\('change', updatePaymentAvailability\)/);
  assert.ok(!/updatePaymentAvailability'\)/.test(src), 'no stray quote after the handler name');
});
