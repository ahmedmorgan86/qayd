// The year of VAT, month by month. Each row is the same report the single-period screen draws, read
// through the same function, so a month here cannot disagree with the month on its own page.
import * as L from './ledger.js';

export async function vatYear(db, companyId, year) {
  const y = String(year).slice(0, 4);
  if (!/^\d{4}$/.test(y)) throw new Error('vat_year_invalid');
  const months = [];
  let outputTax = 0;
  let inputTax = 0;
  let salesBase = 0;
  let purchaseBase = 0;
  let documents = 0;
  for (let m = 1; m <= 12; m += 1) {
    const period = `${y}-${String(m).padStart(2, '0')}`;
    const report = await L.vatReport(db, companyId, period);
    months.push({
      period,
      outputTax: Number(report.outputTax),
      inputTax: Number(report.inputTax),
      net: Number(report.net),
      salesBase: Number(report.outRate.reduce((s, r) => s + Number(r.base), 0)),
      purchaseBase: Number(report.inRate.reduce((s, r) => s + Number(r.base), 0)),
      documents: Number(report.salesCount || 0) + Number(report.creditCount || 0) + Number(report.purchaseCount || 0),
      reconciles: Boolean(report.reconciles),
    });
    outputTax += Number(report.outputTax);
    inputTax += Number(report.inputTax);
    salesBase += Number(report.outRate.reduce((s, r) => s + Number(r.base), 0));
    purchaseBase += Number(report.inRate.reduce((s, r) => s + Number(r.base), 0));
    documents += Number(report.salesCount || 0) + Number(report.creditCount || 0) + Number(report.purchaseCount || 0);
  }
  return {
    year: y, months, documents,
    totals: { outputTax, inputTax, net: outputTax - inputTax, salesBase, purchaseBase },
    // Every month has to tie to the ledger on its own; the year only ties if all twelve do.
    allReconcile: months.every((m) => m.reconciles),
  };
}
