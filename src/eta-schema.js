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

// What each required field is called in the app, and where the person fixes it. The
// authority's own sentence names a path in English ("receiver.id"), which tells the person
// nothing about which box on which screen is empty. This is the translation.
export const FIELD_LABELS = {
  'issuer.id': { ar: 'الرقم الضريبي لشركتك (RIN)', en: "Your company's tax number (RIN)", whereAr: 'الإعدادات', whereEn: 'Settings' },
  'issuer.name': { ar: 'اسم شركتك', en: "Your company's name", whereAr: 'الإعدادات', whereEn: 'Settings' },
  'issuer.address.governate': { ar: 'محافظة الشركة', en: "The company's governorate", whereAr: 'الإعدادات', whereEn: 'Settings' },
  'issuer.address.regionCity': { ar: 'مدينة الشركة', en: "The company's city", whereAr: 'الإعدادات', whereEn: 'Settings' },
  'issuer.address.street': { ar: 'شارع الشركة', en: "The company's street", whereAr: 'الإعدادات', whereEn: 'Settings' },
  'issuer.address.buildingNumber': { ar: 'رقم مبنى الشركة', en: "The company's building number", whereAr: 'الإعدادات', whereEn: 'Settings' },
  'receiver.id': { ar: 'الرقم الضريبي للعميل (RIN)', en: "The customer's tax number (RIN)", whereAr: 'صفحة العميل', whereEn: 'the customer record' },
  'receiver.name': { ar: 'اسم العميل', en: "The customer's name", whereAr: 'صفحة العميل', whereEn: 'the customer record' },
  'receiver.address.governate': { ar: 'محافظة العميل', en: "The customer's governorate", whereAr: 'صفحة العميل', whereEn: 'the customer record' },
  'receiver.address.regionCity': { ar: 'مدينة العميل', en: "The customer's city", whereAr: 'صفحة العميل', whereEn: 'the customer record' },
  'receiver.address.street': { ar: 'شارع العميل', en: "The customer's street", whereAr: 'صفحة العميل', whereEn: 'the customer record' },
  'receiver.address.buildingNumber': { ar: 'رقم مبنى العميل', en: "The customer's building number", whereAr: 'صفحة العميل', whereEn: 'the customer record' },
  taxpayerActivityCode: { ar: 'كود النشاط', en: 'Activity code', whereAr: 'الإعدادات', whereEn: 'Settings' },
  signatures: { ar: 'التوقيع الإلكتروني', en: 'The electronic signature', whereAr: 'وكيل التوقيع', whereEn: 'the signer' },
};

// The same refusals, in the words of the screen that can fix them.
export function explainCheck(check, lang = 'ar') {
  const ar = lang !== 'en';
  const rows = [...((check && check.missing) || []), ...((check && check.rejected) || [])];
  return rows.map((p) => {
    const l = FIELD_LABELS[p.path];
    return {
      path: p.path,
      label: l ? (ar ? l.ar : l.en) : p.path,
      where: l ? (ar ? l.whereAr : l.whereEn) : '',
      why: whyText(p.why, lang),
    };
  });
}

// Every refusal the structure gives is a sentence the person reads, so it exists in both
// languages here, next to the rule that produced it. A field path is the authority's own
// English and stays as it is; the sentence beside it is ours.
const why = (en, ar) => ({ en, ar });
export const whyText = (w, lang) => (typeof w === 'string' ? w : (lang === 'en' ? w.en : w.ar));

const blank = (v) => v === undefined || v === null || v === '';

export function validateInvoicePayload(payload) {
  const missing = [];
  const rejected = [];
  const need = (obj, keys, where) => {
    for (const k of keys) {
      if (blank(obj && obj[k])) missing.push({ path: `${where}${where ? '.' : ''}${k}`, why: why('required by the structure and not filled', 'مطلوب في البنية ولم يُملأ') });
    }
  };

  need(payload, REQUIRED_CORE, '');
  if (payload && !blank(payload.documentType) && !DOC_TYPES[payload.documentType]) {
    rejected.push({ path: 'documentType', why: why(`must be i, c or d, got ${payload.documentType}`, `يجب أن يكون i أو c أو d، والموجود ${payload.documentType}`) });
  }
  if (payload && !blank(payload.documentTypeVersion) && payload.documentTypeVersion !== '1.0') {
    rejected.push({ path: 'documentTypeVersion', why: why(`must be 1.0, got ${payload.documentTypeVersion}`, `يجب أن تكون 1.0، والموجود ${payload.documentTypeVersion}`) });
  }
  // The issue time is UTC and cannot be in the future, per the structure page.
  if (payload && !blank(payload.dateTimeIssued)) {
    const when = Date.parse(payload.dateTimeIssued);
    if (Number.isNaN(when)) rejected.push({ path: 'dateTimeIssued', why: why('not a date the structure accepts', 'تاريخ لا تقبله البنية') });
    else if (when > Date.now() + 60_000) rejected.push({ path: 'dateTimeIssued', why: why('is in the future; the structure does not allow it', 'في المستقبل، والبنية لا تسمح بذلك') });
    else if (!/[zZ]|[+-]\d\d:?\d\d$/.test(String(payload.dateTimeIssued))) {
      rejected.push({ path: 'dateTimeIssued', why: why('is not marked with a UTC offset', 'غير محدد بفارق توقيت UTC') });
    }
  }

  if (payload && payload.issuer) {
    need(payload.issuer, REQUIRED_ISSUER, 'issuer');
    need(payload.issuer.address, REQUIRED_ISSUER_ADDRESS, 'issuer.address');
    if (!blank(payload.issuer.type) && !['B', 'P', 'F'].includes(payload.issuer.type)) {
      rejected.push({ path: 'issuer.type', why: why(`must be B, P or F, got ${payload.issuer.type}`, `يجب أن يكون B أو P أو F، والموجود ${payload.issuer.type}`) });
    }
    if (payload.issuer.address && !blank(payload.issuer.address.country) && payload.issuer.address.country !== 'EG') {
      rejected.push({ path: 'issuer.address.country', why: why('must be EG for a business in Egypt', 'يجب أن يكون EG لشركة في مصر') });
    }
  }
  // The registration numbers have shapes the authority checks before anything else, and a rejection
  // there costs a round trip and reads as a structure error rather than "your tax number is short".
  // Rules 1-3 on https://sdk.invoicing.eta.gov.eg/main-calculations/ (read 21 December 2026):
  // seller.rin is 9 digits; a business buyer's id is 9; a person buyer's id, when given, is 14.
  const digitsOf = (v) => String(v == null ? '' : v).trim();
  if (payload && payload.issuer && !blank(payload.issuer.id) && !/^\d{9}$/.test(digitsOf(payload.issuer.id))) {
    rejected.push({ path: 'issuer.id', why: why('must be the 9 digits of the registration number', 'يجب أن يكون 9 أرقام من الرقم الضريبي') });
  }
  if (payload && payload.receiver) {
    need(payload.receiver, REQUIRED_RECEIVER, 'receiver');
    const rid = digitsOf(payload.receiver.id);
    if (!blank(rid) && payload.receiver.type === 'B' && !/^\d{9}$/.test(rid)) {
      rejected.push({ path: 'receiver.id', why: why('a business buyer needs 9 digits', 'العميل المسجّل يحتاج 9 أرقام') });
    }
    if (!blank(rid) && payload.receiver.type === 'P' && !/^\d{14}$/.test(rid)) {
      rejected.push({ path: 'receiver.id', why: why('a person buyer needs 14 digits when the id is given', 'العميل الفرد يحتاج 14 رقمًا عند إدخال الرقم') });
    }
    need(payload.receiver.address, REQUIRED_RECEIVER_ADDRESS, 'receiver.address');
    if (!blank(payload.receiver.type) && !['B', 'P', 'F'].includes(payload.receiver.type)) {
      rejected.push({ path: 'receiver.type', why: why(`must be B, P or F, got ${payload.receiver.type}`, `يجب أن يكون B أو P أو F، والموجود ${payload.receiver.type}`) });
    }
    if (payload.issuer && payload.receiver.id && payload.issuer.id === payload.receiver.id) {
      rejected.push({ path: 'receiver.id', why: why('is the issuer: receiver and issuer cannot be the same', 'هو المُصدِر نفسه: لا يمكن أن يكون العميل والمُصدِر واحدًا') });
    }
  }

  if (payload && Array.isArray(payload.invoiceLines)) {
    if (payload.invoiceLines.length === 0) missing.push({ path: 'invoiceLines', why: why('at least one line is required', 'سطر واحد على الأقل مطلوب') });
    payload.invoiceLines.forEach((line, i) => {
      need(line, REQUIRED_LINE, `invoiceLines[${i}]`);
      if (!blank(line.itemType) && !['GS1', 'EGS'].includes(line.itemType)) {
        rejected.push({ path: `invoiceLines[${i}].itemType`, why: why(`must be GS1 or EGS, got ${line.itemType}`, `يجب أن يكون GS1 أو EGS، والموجود ${line.itemType}`) });
      }
      if (!blank(line.quantity) && !(Number(line.quantity) > 0)) {
        rejected.push({ path: `invoiceLines[${i}].quantity`, why: why('must be larger than 0', 'يجب أن يكون أكبر من صفر') });
      }
      if (line.unitValue && blank(line.unitValue.currencySold)) {
        missing.push({ path: `invoiceLines[${i}].unitValue.currencySold`, why: why('required by the structure', 'مطلوب في البنية') });
      }
      if (Array.isArray(line.taxableItems)) {
        line.taxableItems.forEach((t, j) => {
          need(t, ['taxType', 'amount', 'rate'], `invoiceLines[${i}].taxableItems[${j}]`);
          if (!blank(t.rate) && (Number(t.rate) < 0 || Number(t.rate) > 999)) {
            rejected.push({ path: `invoiceLines[${i}].taxableItems[${j}].rate`, why: why('must be between 0 and 999', 'يجب أن يكون بين 0 و999') });
          }
        });
      }
      // Rules 5-7 and 11: five decimals at most on quantity and price, a price that is not negative, and
      // a line total that is exactly what the authority multiplies out. The last one is the check that
      // would have caught a rounded salesTotal before a document went out.
      const decimals = (v) => { const t = String(v == null ? '' : v); const i = t.indexOf('.'); return i < 0 ? 0 : t.length - i - 1; };
      if (!blank(line.quantity) && decimals(line.quantity) > 5) {
        rejected.push({ path: `invoiceLines[${i}].quantity`, why: why('has more than 5 decimals', 'فيه أكثر من 5 خانات عشرية') });
      }
      const price = line.unitValue ? line.unitValue.amountEGP : null;
      if (!blank(price)) {
        if (decimals(price) > 5) rejected.push({ path: `invoiceLines[${i}].unitValue.amountEGP`, why: why('has more than 5 decimals', 'فيه أكثر من 5 خانات عشرية') });
        if (Number(price) < 0) rejected.push({ path: `invoiceLines[${i}].unitValue.amountEGP`, why: why('cannot be negative', 'لا يمكن أن يكون سالبًا') });
        if (!blank(line.quantity) && !blank(line.salesTotal)) {
          const want = Math.round(Number(line.quantity) * 1000) * Math.round(Number(price) * 100);
          const got = Math.round(Number(line.salesTotal) * 100000);
          if (want !== got) {
            rejected.push({ path: `invoiceLines[${i}].salesTotal`, why: why(`is ${line.salesTotal}, and quantity × unit price is ${want / 100000}`, `المسجّل ${line.salesTotal}، وحاصل الكمية × السعر ${want / 100000}`) });
          }
        }
      }
      if (line.discount && !blank(line.discount.rate) && (Number(line.discount.rate) < 0 || Number(line.discount.rate) > 100)) {
        rejected.push({ path: `invoiceLines[${i}].discount.rate`, why: why('must be between 0 and 100', 'يجب أن يكون بين 0 و100') });
      }
    });
  }

  // At least the issuer signature has to be present; a service provider's is optional.
  if (payload && Array.isArray(payload.signatures)) {
    if (!payload.signatures.some((s) => s && s.type === 'I' && !blank(s.value))) {
      missing.push({ path: 'signatures', why: why('the issuer signature (type I) is required by the structure', 'توقيع المُصدِر (النوع I) مطلوب في البنية') });
    }
    for (const s of payload.signatures) {
      if (s && !blank(s.type) && !['I', 'S'].includes(s.type)) {
        rejected.push({ path: 'signatures[].type', why: why(`must be I or S, got ${s.type}`, `يجب أن يكون I أو S، والموجود ${s.type}`) });
      }
    }
  }

  return { ok: missing.length === 0 && rejected.length === 0, missing, rejected };
}
