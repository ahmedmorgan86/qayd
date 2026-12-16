// Validation against the Egyptian Tax Authority's published Invoice v1.0 structure.
//
// The rules below are transcribed from the ETA SDK page saved at
// docs/eta/invoice-v1.0-structure.md (https://sdk.invoicing.eta.gov.eg/documents/invoice-v1-0/,
// fetched 2026-12-16). They are the structure the page publishes: required elements, the
// allowed values it names, and the ranges it states. This is not the official XSD: ETA does
// not publish a machine-readable schema on that page, so a submission still has to be
// accepted by PreProd before anyone calls it valid.

const REQUIRED_CORE = ['issuer', 'receiver', 'documentType', 'documentTypeVersion', 'dateTimeIssued',
  'taxpayerActivityCode', 'internalId', 'invoiceLines', 'totalSalesAmount', 'totalDiscountAmount',
  'netAmount', 'taxTotals', 'totalAmount', 'signatures'];
const REQUIRED_ISSUER = ['type', 'id', 'name', 'address'];
const REQUIRED_ISSUER_ADDRESS = ['branchId', 'country', 'governate', 'regionCity', 'street', 'buildingNumber'];
const REQUIRED_RECEIVER = ['type', 'id', 'name', 'address'];
const REQUIRED_RECEIVER_ADDRESS = ['country', 'governate', 'regionCity', 'street', 'buildingNumber'];
const REQUIRED_LINE = ['description', 'itemType', 'itemCode', 'unitType', 'quantity', 'unitValue',
  'salesTotal', 'total', 'netTotal', 'taxableItems'];
const DOC_TYPES = { i: 'Invoice', c: 'Credit note', d: 'Debit note' };

const blank = (v) => v === undefined || v === null || v === '';

export function validateInvoicePayload(payload) {
  const missing = [];
  const rejected = [];
  const need = (obj, keys, where) => {
    for (const k of keys) {
      if (blank(obj && obj[k])) missing.push({ path: `${where}${where ? '.' : ''}${k}`, why: 'required by the structure and not filled' });
    }
  };

  need(payload, REQUIRED_CORE, '');
  if (payload && !blank(payload.documentType) && !DOC_TYPES[payload.documentType]) {
    rejected.push({ path: 'documentType', why: `must be i, c or d, got ${payload.documentType}` });
  }
  if (payload && !blank(payload.documentTypeVersion) && payload.documentTypeVersion !== '1.0') {
    rejected.push({ path: 'documentTypeVersion', why: `must be 1.0, got ${payload.documentTypeVersion}` });
  }
  // The issue time is UTC and cannot be in the future, per the structure page.
  if (payload && !blank(payload.dateTimeIssued)) {
    const when = Date.parse(payload.dateTimeIssued);
    if (Number.isNaN(when)) rejected.push({ path: 'dateTimeIssued', why: 'not a date the structure accepts' });
    else if (when > Date.now() + 60_000) rejected.push({ path: 'dateTimeIssued', why: 'is in the future; the structure does not allow it' });
    else if (!/[zZ]|[+-]\d\d:?\d\d$/.test(String(payload.dateTimeIssued))) {
      rejected.push({ path: 'dateTimeIssued', why: 'is not marked with a UTC offset' });
    }
  }

  if (payload && payload.issuer) {
    need(payload.issuer, REQUIRED_ISSUER, 'issuer');
    need(payload.issuer.address, REQUIRED_ISSUER_ADDRESS, 'issuer.address');
    if (!blank(payload.issuer.type) && !['B', 'P', 'F'].includes(payload.issuer.type)) {
      rejected.push({ path: 'issuer.type', why: `must be B, P or F, got ${payload.issuer.type}` });
    }
    if (payload.issuer.address && !blank(payload.issuer.address.country) && payload.issuer.address.country !== 'EG') {
      rejected.push({ path: 'issuer.address.country', why: 'must be EG for a business in Egypt' });
    }
  }
  if (payload && payload.receiver) {
    need(payload.receiver, REQUIRED_RECEIVER, 'receiver');
    need(payload.receiver.address, REQUIRED_RECEIVER_ADDRESS, 'receiver.address');
    if (!blank(payload.receiver.type) && !['B', 'P', 'F'].includes(payload.receiver.type)) {
      rejected.push({ path: 'receiver.type', why: `must be B, P or F, got ${payload.receiver.type}` });
    }
    if (payload.issuer && payload.receiver.id && payload.issuer.id === payload.receiver.id) {
      rejected.push({ path: 'receiver.id', why: 'is the issuer: receiver and issuer cannot be the same' });
    }
  }

  if (payload && Array.isArray(payload.invoiceLines)) {
    if (payload.invoiceLines.length === 0) missing.push({ path: 'invoiceLines', why: 'at least one line is required' });
    payload.invoiceLines.forEach((line, i) => {
      need(line, REQUIRED_LINE, `invoiceLines[${i}]`);
      if (!blank(line.itemType) && !['GS1', 'EGS'].includes(line.itemType)) {
        rejected.push({ path: `invoiceLines[${i}].itemType`, why: `must be GS1 or EGS, got ${line.itemType}` });
      }
      if (!blank(line.quantity) && !(Number(line.quantity) > 0)) {
        rejected.push({ path: `invoiceLines[${i}].quantity`, why: 'must be larger than 0' });
      }
      if (line.unitValue && blank(line.unitValue.currencySold)) {
        missing.push({ path: `invoiceLines[${i}].unitValue.currencySold`, why: 'required by the structure' });
      }
      if (Array.isArray(line.taxableItems)) {
        line.taxableItems.forEach((t, j) => {
          need(t, ['taxType', 'amount', 'rate'], `invoiceLines[${i}].taxableItems[${j}]`);
          if (!blank(t.rate) && (Number(t.rate) < 0 || Number(t.rate) > 999)) {
            rejected.push({ path: `invoiceLines[${i}].taxableItems[${j}].rate`, why: 'must be between 0 and 999' });
          }
        });
      }
      if (line.discount && !blank(line.discount.rate) && (Number(line.discount.rate) < 0 || Number(line.discount.rate) > 100)) {
        rejected.push({ path: `invoiceLines[${i}].discount.rate`, why: 'must be between 0 and 100' });
      }
    });
  }

  // At least the issuer signature has to be present; a service provider's is optional.
  if (payload && Array.isArray(payload.signatures)) {
    if (!payload.signatures.some((s) => s && s.type === 'I' && !blank(s.value))) {
      missing.push({ path: 'signatures', why: 'the issuer signature (type I) is required by the structure' });
    }
    for (const s of payload.signatures) {
      if (s && !blank(s.type) && !['I', 'S'].includes(s.type)) {
        rejected.push({ path: 'signatures[].type', why: `must be I or S, got ${s.type}` });
      }
    }
  }

  return { ok: missing.length === 0 && rejected.length === 0, missing, rejected };
}
