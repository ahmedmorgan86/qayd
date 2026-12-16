// The QR a printed document carries.
//
// ETA's own FAQ for the e-receipt solution (eta.gov.eg, FAQs-V18, November 2022) requires the
// printed document to carry the document's unique identifier (UUID) and a QR code, so the
// reader can look the document up on the authority's system. ETA's SDK does not publish a
// separate field layout for an invoice QR the way it does for receipts, and their toolkit QR
// endpoint generates one from a receipt payload that already carries the UUID, so this
// renders the lookup reference and nothing invented: the QR holds the document's UUID once
// the authority has accepted it, and the printed page says so plainly before that.
import qrcode from 'qrcode-generator';

export function qrSvg(text, { size = 120, margin = 1 } = {}) {
  const qr = qrcode(0, 'M');
  qr.addData(String(text));
  qr.make();
  const count = qr.getModuleCount();
  const cells = [];
  for (let r = 0; r < count; r += 1) {
    for (let c = 0; c < count; c += 1) {
      if (qr.isDark(r, c)) cells.push(`<rect x="${c + margin}" y="${r + margin}" width="1" height="1"/>`);
    }
  }
  const box = count + margin * 2;
  return `<svg class="qr" viewBox="0 0 ${box} ${box}" width="${size}" height="${size}" role="img" aria-label="QR" shape-rendering="crispEdges"><rect width="${box}" height="${box}" fill="#fff"/><g fill="#000">${cells.join('')}</g></svg>`;
}

// What the QR carries for a document: the ETA UUID when the authority accepted it, and
// nothing at all when it has not, because a QR that points at nothing is worse than none.
export function documentQr(doc, { size } = {}) {
  const uuid = doc && doc.eta_uuid ? String(doc.eta_uuid) : null;
  if (!uuid) return null;
  return { uuid, svg: qrSvg(uuid, { size }) };
}
