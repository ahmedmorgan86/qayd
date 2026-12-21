// The authority's own rules, checked here before a document leaves: a registration number of the wrong
// length, a price with more than five decimals, a line total that is not quantity × price. Each one is
// a rejection at the other end that reads like a structure error, and each one costs a round trip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateInvoicePayload } from '../src/eta-schema.js';

const line = (over = {}) => ({
  description: 'بند', itemType: 'EGS', itemCode: '1', unitType: 'EA',
  quantity: 1, unitValue: { currencySold: 'EGP', amountEGP: 100 }, salesTotal: 100,
  total: 114, netTotal: 100, totalTaxableFees: 0, itemsDiscount: 0, discount: { amount: 0 },
  taxableItems: [{ taxType: 'T1', subType: 'V001', rate: 14, amount: 14 }], internalCode: '1',
  ...over,
});

const payload = (over = {}) => ({
  issuer: { type: 'B', id: '100200300', name: 'شركة', address: { branchId: '0', country: 'EG', governate: 'القاهرة', regionCity: 'القاهرة', street: 'شارع', buildingNumber: '1' } },
  receiver: { type: 'B', id: '123456789', name: 'عميل', address: { country: 'EG', governate: 'القاهرة', regionCity: 'القاهرة', street: 'شارع', buildingNumber: '1' } },
  documentType: 'i', documentTypeVersion: '1.0', dateTimeIssued: '2026-12-20T10:00:00Z',
  taxpayerActivityCode: '4669', internalId: 'INV-1', invoiceLines: [line()],
  totalSalesAmount: 100, totalDiscountAmount: 0, netAmount: 100,
  taxTotals: [{ taxType: 'T1', amount: 14 }], totalItemsDiscountAmount: 0, totalAmount: 114,
  signatures: [{ type: 'I', value: 'sig' }],
  ...over,
});

const paths = (res) => [...res.missing, ...res.rejected].map((x) => x.path);

test('a good document passes', () => {
  const res = validateInvoicePayload(payload());
  assert.deepEqual(paths(res), [], `a valid document was rejected: ${paths(res).join(', ')}`);
});

test('the registration numbers have the lengths the authority checks', () => {
  assert.ok(paths(validateInvoicePayload(payload({ issuer: { ...payload().issuer, id: '10020030' } }))).includes('issuer.id'), 'a 8-digit issuer passed');
  assert.ok(paths(validateInvoicePayload(payload({ receiver: { ...payload().receiver, id: '12345678' } }))).includes('receiver.id'), 'a short business buyer passed');
  assert.ok(paths(validateInvoicePayload(payload({ receiver: { ...payload().receiver, type: 'P', id: '1234567890123' } }))).includes('receiver.id'), 'a 13-digit person buyer passed');
  assert.deepEqual(paths(validateInvoicePayload(payload({ receiver: { ...payload().receiver, type: 'P', id: '12345678901234' } }))), [], 'a 14-digit person buyer was rejected');
});

test('a price with more than five decimals is refused before it is sent', () => {
  const bad = line({ quantity: 1, unitValue: { currencySold: 'EGP', amountEGP: 1.234567 }, salesTotal: 1.234567 });
  assert.ok(paths(validateInvoicePayload(payload({ invoiceLines: [bad] }))).includes('invoiceLines[0].unitValue.amountEGP'));
});

test('a negative price is refused', () => {
  const bad = line({ quantity: 1, unitValue: { currencySold: 'EGP', amountEGP: -5 }, salesTotal: -5 });
  assert.ok(paths(validateInvoicePayload(payload({ invoiceLines: [bad] }))).includes('invoiceLines[0].unitValue.amountEGP'));
});

test('a line total that is not quantity × price is refused, and the message names both numbers', () => {
  // The defect this check exists for: 1.005 at 1.00 sent as 1.01.
  const bad = line({ quantity: 1.005, unitValue: { currencySold: 'EGP', amountEGP: 1 }, salesTotal: 1.01 });
  const res = validateInvoicePayload(payload({ invoiceLines: [bad] }));
  const hit = res.rejected.find((r) => r.path === 'invoiceLines[0].salesTotal');
  assert.ok(hit, 'a rounded line total passed the check');
  assert.match(`${hit.why.ar} ${hit.why.en}`, /1\.01/, 'the message does not name the figure that was sent');
  assert.match(`${hit.why.ar} ${hit.why.en}`, /1\.005/, 'the message does not name the product');
  // And the exact one passes.
  assert.deepEqual(paths(validateInvoicePayload(payload({ invoiceLines: [line({ quantity: 1.005, unitValue: { currencySold: 'EGP', amountEGP: 1 }, salesTotal: 1.005 })] }))), []);
});
