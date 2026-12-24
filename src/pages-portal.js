// The two pages a customer can open: their statement, and a refusal that says why.
// Both stand on their own - no app shell, no navigation into the books - because the person
// reading them has no account here and must not be able to walk into one.
import { esc, THEME_CSS } from './ui.js';
import { L, fmtDate } from './i18n.js';

const money = (cents) => new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  .format(Number(cents || 0) / 100);

const shell = ({ lang, title, body, theme = 'console-light' }) => `<!doctype html><html lang="${lang === 'en' ? 'en' : 'ar'}" dir="${lang === 'en' ? 'ltr' : 'rtl'}" data-theme="${esc(theme)}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)}</title>
<style>${THEME_CSS}
  /* The product's own font, served from this server. The page a customer opens used a system stack,
     so it was drawn in whatever the customer's machine had - a fallback in a different width and
     shape from every other page we ship. The gate walks these two routes now, which is how it was
     found. */
  @font-face{
    font-family:'Cairo';font-style:normal;font-weight:100 900;font-display:swap;
    src:url('/fonts/cairo-arabic.woff2') format('woff2');
    unicode-range:U+0600-06FF,U+0750-077F,U+0870-0891,U+0897-08E1,U+08E3-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FE74,U+FE76-FEFC,U+102E0-102FB,U+10E60-10E7E,U+1EE00-1EEBB;
  }
  @font-face{
    font-family:'Cairo';font-style:normal;font-weight:100 900;font-display:swap;
    src:url('/fonts/cairo-latin.woff2') format('woff2');
    unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
  }
  /* Every colour here comes from the theme, so a customer who opens this page in the company's dark
     theme sees the same dark surface the company sees. The literals are fallbacks only. */
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg,#f6f7f9);color:var(--ink,#14161a);font-family:'Cairo',"Segoe UI",Tahoma,system-ui,sans-serif;line-height:1.6}
  .wrap{max-width:56rem;margin:0 auto;padding:16px}
  header{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:16px}
  h1{font-size:20px;margin:0}
  .muted{color:var(--muted,#5b616b)}
  .small{font-size:13px}
  .card{background:var(--card,#fff);border:1px solid var(--border,#e3e5e9);border-radius:12px;padding:16px;margin-bottom:16px}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
  .kpi{border:1px solid var(--border,#e3e5e9);border-radius:10px;padding:12px}
  .kpi b{display:block;font-size:20px;font-variant-numeric:tabular-nums}
  /* A money table on a phone is wider than the screen. The table scrolls inside its own box; the
     page must not, or the customer reads a statement that is cut off on the right. */
  .tw{overflow-x:auto;-webkit-overflow-scrolling:touch;margin-bottom:16px}
  table{width:100%;border-collapse:collapse;font-size:14px}
  th,td{padding:10px 8px;border-bottom:1px solid var(--border,#e3e5e9);text-align:start}
  th{background:var(--surface-2,#fafbfc);font-weight:700}
  td.n{font-variant-numeric:tabular-nums;direction:ltr;text-align:end;white-space:nowrap}
  a.btn,button.btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:44px;padding:10px 16px;border-radius:10px;border:1px solid var(--border,#e3e5e9);background:var(--card,#fff);color:var(--ink,#14161a);text-decoration:none;font:inherit;cursor:pointer}
  a.btn.primary{background:var(--brand,#1f6feb);border-color:var(--brand,#1f6feb);color:var(--brand-ink,#fff)}
  .row{display:flex;gap:8px;flex-wrap:wrap}
  @media (max-width:420px){ .wrap{padding:12px} h1{font-size:18px} th,td{padding:8px 6px} }
  @media print{ body{background:#fff;color:#000} .noprint{display:none} .card{border:0;padding:0} }
</style></head><body><div class="wrap">${body}</div></body></html>`;

export function statementPage({ lang, company, partner, invoices, credits, totals, invoiceLinks, expiresAt, theme }) {
  const t = (ar, en) => esc(L(lang, ar, en));
  const name = lang === 'en' ? partner.name_en || partner.name_ar : partner.name_ar || partner.name_en;
  const rows = invoices.map((d) => `<tr>
    <td class="small">${esc(d.doc_no || '')}</td>
    <td class="small">${esc(fmtDate(d.issue_datetime, lang))}</td>
    <td class="n">${esc(money(d.total_cents))}</td>
    <td class="n">${esc(money(d.paid_cents))}</td>
    <td class="n">${esc(money(d.open_cents))}</td>
    <td class="noprint">${invoiceLinks && invoiceLinks[d.id] ? `<a class="btn small" href="${esc(invoiceLinks[d.id])}">${t('عرض', 'View')}</a>` : ''}</td>
  </tr>`).join('');
  const creditRows = credits.map((d) => `<tr>
    <td class="small">${esc(d.doc_no || '')}</td>
    <td class="small">${esc(fmtDate(d.issue_datetime, lang))}</td>
    <td class="n">${esc(money(d.total_cents))}</td>
  </tr>`).join('');
  return shell({
    lang,
    theme,
    title: `${name} — ${L(lang, 'كشف حساب', 'Statement')}`,
    body: `
    <header>
      <div><h1>${esc(company)}</h1><div class="muted small">${t('كشف حساب العميل', 'Customer statement')} · ${esc(name)}</div></div>
      <div class="row noprint"><button class="btn" type="button" data-print>${t('طباعة / حفظ PDF', 'Print / save PDF')}</button></div><script>document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('[data-print]');if(b){e.preventDefault();window.print();}});</script>
    </header>
    <div class="card">
      <div class="kpis">
        <div class="kpi"><span class="small muted">${t('إجمالي الفواتير', 'Invoiced')}</span><b>${esc(money(totals.billed))}</b></div>
        <div class="kpi"><span class="small muted">${t('إشعارات دائنة', 'Credit notes')}</span><b>${esc(money(totals.credited))}</b></div>
        <div class="kpi"><span class="small muted">${t('المدفوع', 'Paid')}</span><b>${esc(money(totals.paid))}</b></div>
        <div class="kpi"><span class="small muted">${t('المتبقي', 'Open')}</span><b>${esc(money(totals.open))}</b></div>
      </div>
    </div>
    <div class="card">
      <h2 style="font-size:16px;margin:0 0 8px">${t('الفواتير', 'Invoices')}</h2>
      ${invoices.length ? `<div class="tw"><table><thead><tr>
        <th>${t('الرقم', 'Number')}</th><th>${t('التاريخ', 'Date')}</th>
        <th>${t('الإجمالي', 'Total')}</th><th>${t('المدفوع', 'Paid')}</th><th>${t('المتبقي', 'Open')}</th><th class="noprint"></th>
      </tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="muted">${t('لا فواتير صادرة بعد.', 'No issued invoices yet.')}</p>`}
    </div>
    ${credits.length ? `<div class="card">
      <h2 style="font-size:16px;margin:0 0 8px">${t('إشعارات دائنة', 'Credit notes')}</h2>
      <div class="tw"><table><thead><tr><th>${t('الرقم', 'Number')}</th><th>${t('التاريخ', 'Date')}</th><th>${t('القيمة', 'Value')}</th></tr></thead><tbody>${creditRows}</tbody></table></div>
    </div>` : ''}
    <p class="small muted">${t('هذه صفحة خاصة برابط موقّع، تنتهي صلاحيتها في', 'This page opens from a signed link that expires on')} ${esc(fmtDate(new Date(expiresAt).toISOString(), lang))}. ${t('لو الرابط مش بتاعك، اقفله.', 'If the link is not yours, close it.')}</p>`,
  });
}

export function portalRefusalPage({ lang, reason, theme }) {
  const t = (ar, en) => esc(L(lang, ar, en));
  const text = reason === 'expired'
    ? [t('الرابط انتهت صلاحيته', 'This link has expired'), t('اطلب من المحاسب رابطًا جديدًا.', 'Ask your accountant for a new link.')]
    : [t('الرابط غير صحيح', 'This link is not valid'), t('الرابط ناقص أو اتغيّر. اطلب من المحاسب رابطًا جديدًا.', 'The link is incomplete or was changed. Ask your accountant for a new one.')];
  return shell({
    lang,
    theme,
    title: text[0],
    body: `<div class="card"><h1>${text[0]}</h1><p class="muted">${text[1]}</p></div>`,
  });
}
