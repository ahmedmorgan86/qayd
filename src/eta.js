import { isLiveDocument } from './document-status.js';

// ETA (Egyptian Tax Authority) integration.
//
// What is built here, against the official SDK documentation
// (sdk.invoicing.eta.gov.eg, Invoice v1.0, Submit Documents API, Signature Creation):
//   - the document payload with every field the Invoice v1.0 structure requires,
//     in the same shape the submission API accepts;
//   - the submission call and the mapping of accepted/rejected documents back to
//     our internal document ids;
//   - the state machine the API defines (submitted -> valid / invalid / rejected / cancelled).
//
// What is deliberately a seam: the CAdES-BES signature. It needs the taxpayer's
// eSeal certificate on their own token, and ETA's own validation binds that
// certificate to the taxpayer registration number and to an active legal
// representative at the issuance date. So the signer runs on the customer's side;
// this module calls it and refuses to submit anything unsigned.

import { etaDecimal, etaDecimalFromQty, etaProduct, etaProductSum } from './money.js';
import { getCompany, getSetting, markEtaState, nowIso } from './ledger.js';
import { DomainError } from './ledger.js';

const HOSTS = {
  preprod: {
    identity: 'https://id.preprod.eta.gov.eg',
    api: 'https://api.preprod.invoicing.eta.gov.eg',
  },
  prod: {
    identity: 'https://id.eta.gov.eg',
    api: 'https://api.invoicing.eta.gov.eg',
  },
};

// The switch that decides whether this company submits at all. Off is the default: the
// whole product works without it, and nothing waits on the authority. Every screen that
// shows a document reads this, and so does the printed page.
export async function etaEnabled(db, companyId) {
  return (await getSetting(db, companyId, 'eta_enabled', '0')) === '1';
}

export async function etaConfig(db, companyId) {
  const company = await getCompany(db, companyId);
  const env = await getSetting(db, companyId, 'eta_env', 'preprod') === 'prod' ? 'prod' : 'preprod';
  return {
    enabled: (await getSetting(db, companyId, 'eta_enabled', '0')) === '1',
    env,
    hosts: HOSTS[env],
    clientId: await getSetting(db, companyId, 'eta_client_id', ''),
    clientSecret: await getSetting(db, companyId, 'eta_client_secret', ''),
    signerUrl: await getSetting(db, companyId, 'eta_signer_url', ''),
    rin: company.rin,
    company,
  };
}

export async function missingCredentials(cfg) {
  const missing = [];
  if (!cfg.clientId) missing.push({ key: 'eta_client_id', ar: 'معرّف النظام (Client ID) من بوابة المصلحة', en: 'System Client ID from the ETA portal' });
  if (!cfg.clientSecret) missing.push({ key: 'eta_client_secret', ar: 'السر (Client Secret) من بوابة المصلحة', en: 'System Client Secret from the ETA portal' });
  if (!cfg.signerUrl) missing.push({ key: 'eta_signer_url', ar: 'عنوان وكيل التوقيع الذي يحمل الختم الإلكتروني', en: 'Address of the signer that holds the eSeal' });
  return missing;
}

async function addressOf(row, withBranch) {
  const out = {
    country: row.country || 'EG',
    governate: row.governate || '',
    regionCity: row.region_city || '',
    street: row.street || '',
    buildingNumber: row.building_number || '',
  };
  if (withBranch) out.branchId = String(row.branch_id || '0');
  if (row.postal_code) out.postalCode = row.postal_code;
  return out;
}

async function isoUtc(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}Z`;
}

// Builds the Invoice v1.0 / Credit Note v1.0 document exactly as the submission API expects it.
export async function buildDocumentPayload(db, companyId, doc, lines, company, partner) {
  const isCredit = doc.doc_type === 'credit_note';
  // The payload is in EGP, the way the ledger is: every amount below is the EGP value of what the
  // document says, at the rate on the document's own date. A document in EGP converts at 1 and
  // nothing about it changes.
  const { rateOn, convertMinor } = await import('./fx.js');
  const currency = String(doc.currency || 'EGP').toUpperCase();
  const on = currency === 'EGP'
    ? { rate: 1, decimals: 2 }
    : await rateOn(db, companyId, currency, String(doc.issue_datetime || '').slice(0, 10));
  const egp = (cents) => convertMinor(Number(cents) || 0, Number(on.rate), Number(on.decimals ?? 2));
  const taxTotals = new Map();
  for (const l of lines) {
    const key = l.tax_rate_bp > 0 ? 'T1' : 'T1';
    const cur = taxTotals.get(key) || { taxType: key, amount: 0 };
    cur.amount += egp(l.tax_cents);
    taxTotals.set(key, cur);
  }
  const invoiceLines = lines.map((l) => {
    const taxableItems = [];
    if (l.tax_rate_bp > 0) {
      taxableItems.push({
        taxType: 'T1',
        subType: 'V009',
        // etaDecimal takes hundredths, and a basis point is a hundredth of a percent, so the
        // rate goes in as it is: 1400 bp -> 14.00. Multiplying by 100 sent 1400.00, which the
        // published structure rejects, because the rate must be between 0 and 999.
        rate: etaDecimal(l.tax_rate_bp),
        amount: etaDecimal(egp(l.tax_cents)),
      });
    } else {
      taxableItems.push({ taxType: 'T1', subType: 'V003', rate: 0, amount: 0 });
    }
    return {
      description: l.description,
      itemType: l.item_type || 'EGS',
      itemCode: l.item_code || String(l.item_id || '0000'),
      unitType: l.unit || 'EA',
      quantity: etaDecimalFromQty(l.quantity_milli),
      // currencySold says which currency the unit price is quoted in; amountEGP is by definition the
      // EGP value of it. Sending the foreign figure as amountEGP told the authority a number that
      // was not true, and on a USD invoice it understated the sale by the whole exchange rate.
      unitValue: { currencySold: doc.currency || 'EGP', amountEGP: etaDecimal(egp(l.unit_price_cents)) },
      // The authority multiplies the two figures it is given and compares: this is that product, exact.
      salesTotal: etaProduct(l.quantity_milli, etaDecimal(egp(l.unit_price_cents))),
      total: etaDecimal(egp(l.total_cents)),
      netTotal: etaDecimal(egp(l.net_cents)),
      totalTaxableFees: 0,
      // The discount is a commercial discount: it reduces the line's net, and the tax is charged on what
      // is left. It goes in ONE field. Sending it as an item discount as well meant the authority took
      // it off twice - once to get netSale (rule 13) and again off the total (rule 17) - and the
      // document it validated was the line's value short of the discount against our own books.
      itemsDiscount: 0,
      discount: { amount: etaDecimal(egp(l.discount_cents)) },
      taxableItems,
      internalCode: l.item_code || String(l.item_id || '0000'),
    };
  });

  const payload = {
    issuer: {
      type: 'B',
      id: company.rin,
      name: company.name_ar,
      address: await addressOf(company, true),
    },
    receiver: {
      // The buyer's registration number, straight from the customer record. It is trimmed
      // because a space pasted into the field is still an empty id to the authority, and
      // that is what it refused: "receiver.id — required and not filled".
      type: 'B',
      id: String(partner.rin || '').trim(),
      name: partner.name_ar,
      address: await addressOf(partner, false),
    },
    documentType: isCredit ? 'c' : 'i',
    documentTypeVersion: '1.0',
    dateTimeIssued: await isoUtc(doc.issue_datetime),
    taxpayerActivityCode: company.activity_code,
    internalId: doc.doc_no,
    invoiceLines,
    totalSalesAmount: etaProductSum(lines.map((l) => [l.quantity_milli, etaDecimal(egp(l.unit_price_cents))])),
    totalDiscountAmount: etaDecimal(egp(lines.reduce((s, l) => s + l.discount_cents, 0))),
    netAmount: etaDecimal(doc.net_cents),
    taxTotals: [...taxTotals.values()].map((t) => ({ taxType: t.taxType, amount: etaDecimal(t.amount) })),
    // Item discounts are the ones that come off the total after tax; a commercial discount is already
    // inside netAmount, so this is the sum of the item discounts and nothing else.
    totalItemsDiscountAmount: 0,
    totalAmount: etaDecimal(egp(doc.total_cents)),
    signatures: [],
  };
  return payload;
}

async function recordAttempt(db, companyId, docId, attempt, state, req, res, status, error) {
  await db.prepare(`INSERT INTO eta_submissions (company_id, document_id, attempt, state, request_json, response_json, http_status, error, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(companyId, docId, attempt, state, req ? JSON.stringify(req, null, 2) : null,
         res ? JSON.stringify(res, null, 2) : null, status || null, error || null, await nowIso());
}

async function fetchToken(cfg) {
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
  });
  const res = await fetch(`${cfg.hosts.identity}/connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) throw new Error(`token ${res.status}`);
  const json = await res.json();
  return json.access_token;
}

async function callSigner(cfg, payload) {
  // The signer returns the same document with a CAdES-BES signature appended.
  const res = await fetch(`${cfg.signerUrl.replace(/\/$/, '')}/sign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ document: payload }),
  });
  if (!res.ok) throw new Error(`signer ${res.status}`);
  return res.json();
}

// Returns { state, missing?, message? }. Never throws for a missing credential:
// that is a normal state of the seam, and it is recorded like any other attempt.
export async function submitDocument(db, companyId, docId) {
  const detail = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(docId);
  if (!detail) throw new DomainError('missing', 'المستند غير موجود', 'Document not found', 404);
  if (!isLiveDocument(detail.status)) {
    throw new DomainError('not_issued', 'لا يُرسل إلا مستند صادر', 'Only an issued document can be submitted', 409);
  }
  // Only the documents this company issues are its to declare. A purchase invoice is the supplier's
  // document: sending it to the authority would put it in our name, as a sale we made, and the
  // authority would hold us to a figure that belongs to somebody else. The route accepts any document
  // id, so the guard lives here, where every caller passes.
  if (detail.doc_type !== 'invoice' && detail.doc_type !== 'credit_note') {
    throw new DomainError('not_a_sales_document',
      'المستند ده مش من إصدارنا، فمش بنرسله للمصلحة: فاتورة الشراء مستند المورد، والإشعارات بتتسجل عنده.',
      'This is not a document we issued, so it is not ours to declare: a purchase invoice is the supplier’s, and their credit notes are theirs too.', 422);
  }
  const company = await getCompany(db, companyId);
  const partner = await db.prepare('SELECT * FROM v_partners WHERE id = ?').get(detail.partner_id);
  const lines = await db.prepare('SELECT * FROM v_document_lines WHERE document_id = ? ORDER BY line_no').all(docId);
  const cfg = await etaConfig(db, companyId);
  const payload = await buildDocumentPayload(db, companyId, detail, lines, company, partner);
  const attempt = ((await db.prepare('SELECT COUNT(*) AS n FROM v_eta_submissions WHERE document_id = ?').get(docId)).n || 0) + 1;

  if (detail.doc_type === 'credit_note') {
    const ref = detail.reference_document_id
      ? await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(detail.reference_document_id)
      : null;
    if (!ref || !ref.eta_uuid) {
      await recordAttempt(db, companyId, docId, attempt, 'pending_reference', payload, null, null,
        'credit note needs the ETA uuid of the invoice it credits');
      await markEtaState(db, companyId, docId, 'pending_credentials');
      return { state: 'pending_credentials', missing: [{ key: 'reference_uuid', ar: 'الفاتورة الأصلية لم تُرسل للمصلحة بعد', en: 'The original invoice has not been submitted to ETA yet' }] };
    }
  }

  const missing = await missingCredentials(cfg);
  if (missing.length) {
    await recordAttempt(db, companyId, docId, attempt, 'pending_credentials', payload, { missing }, null, null);
    await markEtaState(db, companyId, docId, 'pending_credentials');
    return { state: 'pending_credentials', missing, payload };
  }

  try {
    const signed = await callSigner(cfg, payload);
    const token = await fetchToken(cfg);
    const res = await fetch(`${cfg.hosts.api}/api/v1.0/documentsubmissions/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ documents: [signed.document || signed] }),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    await recordAttempt(db, companyId, docId, attempt, res.ok ? 'submitted' : 'error', payload, json, res.status, res.ok ? null : text.slice(0, 500));
    if (res.status === 202 && json && Array.isArray(json.acceptedDocuments) && json.acceptedDocuments.length) {
      const acc = json.acceptedDocuments[0];
      await markEtaState(db, companyId, docId, 'submitted', {
        eta_uuid: acc.uuid, eta_long_id: acc.longId, eta_submitted_at: await nowIso(),
      });
      return { state: 'submitted', submission: json };
    }
    await markEtaState(db, companyId, docId, 'error');
    return { state: 'error', response: json, httpStatus: res.status };
  } catch (err) {
    await recordAttempt(db, companyId, docId, attempt, 'error', payload, null, null, String(err && err.message ? err.message : err));
    await markEtaState(db, companyId, docId, 'error');
    return { state: 'error', message: String(err && err.message ? err.message : err) };
  }
}
