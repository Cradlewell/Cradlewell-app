// The invoice for one payment, as HTML. The same markup is shown in the app and printed / saved as PDF.
import { COMPANY } from '../config.js';
import { fmtDate } from './dates.js';
import { INVOICE_LOGO } from './invoice-logo.js';

export const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (n) => `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
  'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const upTo99 = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const upTo999 = (n) => [n >= 100 && `${ONES[Math.floor(n / 100)]} Hundred`, n % 100 && upTo99(n % 100)].filter(Boolean).join(' ');

// Indian numbering (lakh, crore): 125000.5 -> "One Lakh Twenty Five Thousand Rupees and Fifty Paise Only".
export function amountInWords(amount) {
  const paise = Math.round(Number(amount) * 100);
  let r = Math.floor(paise / 100);
  const p = paise % 100;
  const parts = [];
  for (const [size, name] of [[1e7, 'Crore'], [1e5, 'Lakh'], [1e3, 'Thousand']]) {
    const k = Math.floor(r / size);
    if (k) parts.push(`${k >= 100 ? amountInWords(k).replace(/ Rupees? Only$/, '') : upTo99(k)} ${name}`);
    r %= size;
  }
  if (r) parts.push(upTo999(r));
  const rupees = parts.length ? `${parts.join(' ')} ${paise >= 200 ? 'Rupees' : 'Rupee'}` : 'Zero Rupees';
  return `${rupees}${p ? ` and ${upTo99(p)} Paise` : ''} Only`;
}

const addressText = (a) => (a ? [a.line1, a.line2, a.area, a.city, a.pincode].filter(Boolean).join(', ') : '');
const round2 = (n) => Math.round(n * 100) / 100;

// GST is included in the price. Split it out: CGST and SGST are equal halves (rounded to the paisa);
// the taxable value takes the rounding, so the lines always add up to the amount paid.
export function gstSplit(total, rate = COMPANY.gstRate) {
  if (!rate) return { taxable: total, cgst: 0, sgst: 0 };
  const half = round2((total - total / (1 + rate / 100)) / 2);
  return { taxable: round2(total - 2 * half), cgst: half, sgst: half };
}

export const INVOICE_CSS = `
.inv{font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#1F1B2D;font-size:13.5px;line-height:1.45}
.inv *{box-sizing:border-box}.inv p{margin:0}
.inv .top{display:flex;justify-content:space-between;align-items:center;gap:16px;padding-bottom:12px;border-bottom:1px solid #E4E8F5}
.inv .brand-row{display:flex;align-items:center;gap:10px}.inv .logo{width:42px;height:auto;display:block}
.inv .brand{font-size:26px;font-weight:700;color:#5674FC;letter-spacing:-.5px}
.inv .muted{color:#6B6578}.inv .small{font-size:12.5px}
.inv .title{text-align:right}.inv .title h2{margin:0 0 6px;font-size:17px;letter-spacing:.6px;text-transform:uppercase}
.inv .chip{display:inline-block;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:600;background:#E3F4E8;color:#23794A}
.inv .chip.off{background:#EEEDF2;color:#6B6578}
.inv .meta{display:grid;grid-template-columns:repeat(3,1fr);gap:8px 16px;padding:14px 0;border-bottom:1px solid #E4E8F5}.inv .meta .v{font-weight:700}
.inv .parties{display:grid;grid-template-columns:1fr 1fr;gap:24px;padding:14px 0;border-bottom:1px solid #E4E8F5}
.inv .parties .from{text-align:right}.inv .parties .name{font-weight:700;font-size:15px;margin:2px 0 4px}
.inv table{width:100%;border-collapse:collapse;margin-top:14px}
.inv th{background:#EEF1FF;color:#5674FC;font-weight:600;text-align:left;padding:10px 8px;font-size:12.5px}
.inv th:first-child{border-radius:8px 0 0 8px}.inv th:last-child{border-radius:0 8px 8px 0}
.inv td{padding:12px 8px;border-bottom:1px solid #E4E8F5;vertical-align:top}.inv .num{text-align:right;white-space:nowrap}.inv .c{text-align:center}
.inv .svc{font-weight:600}
.inv .sum{margin-left:auto;width:min(100%,300px);padding-top:10px}.inv .sum div{display:flex;justify-content:space-between;padding:4px 0;color:#4A4458}
.inv .total{display:flex;justify-content:space-between;align-items:center;background:#EEF1FF;border-radius:8px;padding:12px;margin:8px 0}
.inv .total b{font-size:14.5px}.inv .total span{font-size:20px;font-weight:700;color:#5674FC}
.inv .words{padding-bottom:14px;border-bottom:1px solid #E4E8F5}
.inv .pay{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;padding-top:14px}
.inv .pay span:nth-child(odd){color:#6B6578}.inv .pay span:nth-child(even){word-break:break-all}

@media (max-width:520px){.inv .meta,.inv .parties{grid-template-columns:1fr}.inv .parties .from{text-align:left}}
`;

const fmtTime12 = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

// p: payment, title: what was booked, customer, address: billing address (or none).
export function invoiceHtml({ p, title, customer, address }) {
  const paid = p.status === 'paid';
  const gst = gstSplit(p.amount);
  const line = (v, cls = 'muted small') => (v ? `<p class="${cls}">${esc(v)}</p>` : '');
  const pair = (k, v) => (v ? `<span>${esc(k)}</span><span>${esc(v)}</span>` : '');
  const sumRow = (k, v) => `<div><span>${esc(k)}</span><span>${v}</span></div>`;
  const half = COMPANY.gstRate / 2;
  const method = [p.method, p.razorpayRef].filter(Boolean).join(' · '); // e.g. UPI · 512345678901 (the bank's reference)
  return `<div class="inv">
<div class="top"><div class="brand-row"><img class="logo" src="${INVOICE_LOGO}" alt="" /><p class="brand">${esc(COMPANY.brand)}</p></div>
  <div class="title"><h2>${COMPANY.gstRate ? 'Tax Invoice' : 'Bill of Supply'}</h2><span class="chip${paid ? '' : ' off'}">${esc(paid ? 'Paid' : p.status.charAt(0).toUpperCase() + p.status.slice(1))}</span></div></div>
<div class="meta">${[['Invoice no.', p.invoiceNo], ['Invoice date', fmtDate(p.date, 'full')], ['Place of supply', COMPANY.placeOfSupply]]
    .map(([k, v]) => `<div><p class="muted small">${esc(k)}</p><p class="v">${esc(v)}</p></div>`).join('')}</div>
<div class="parties"><div>
  <p class="muted small">Billed to</p><p class="name">${esc(customer.name)}</p>
  ${line([customer.mobile && `+91 ${customer.mobile}`, customer.email].filter(Boolean).join('  ·  '))}${line(addressText(address))}
</div><div class="from">
  <p class="muted small">Billed from</p><p class="name">${esc(COMPANY.legalName)}</p>${(COMPANY.address ?? []).map((x) => line(x)).join('')}
  ${line([COMPANY.gstin && `GSTIN: ${COMPANY.gstin}`, COMPANY.cin && `CIN: ${COMPANY.cin}`].filter(Boolean).join('  ·  '))}
  ${line([COMPANY.email, COMPANY.phone && `+91 ${COMPANY.phone}`].filter(Boolean).join('  ·  '))}${line(COMPANY.website)}
</div></div>
<table><thead><tr><th>#</th><th>Service</th><th class="c">Qty</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead>
<tbody><tr><td>1</td><td class="svc">${esc(title)}</td><td class="c">1</td><td class="num">${money(gst.taxable)}</td><td class="num">${money(gst.taxable)}</td></tr></tbody></table>
<div class="sum">${sumRow('Subtotal', money(gst.taxable))}
${COMPANY.gstRate ? sumRow(`CGST @ ${half}%`, money(gst.cgst)) + sumRow(`SGST @ ${half}%`, money(gst.sgst)) : ''}</div>
<div class="total"><b>Total ${paid ? 'paid' : 'due'}</b><span>${money(p.amount)}</span></div>
<p class="muted small words">Amount in words: ${esc(amountInWords(p.amount))}${COMPANY.gstRate ? ` (includes GST ${money(gst.cgst + gst.sgst)})` : ''}</p>
<div class="pay"><span>Payment</span><span>${esc(method)}</span>${pair('Razorpay payment ID', p.razorpayPaymentId)}${pair('Razorpay order ID', p.razorpayOrderId)}${pair('Paid on', paid && [fmtDate(p.date, 'full'), fmtTime12(p.time)].filter(Boolean).join(', '))}</div>
</div>`;
}

export const invoiceDocument = (data) => `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Invoice ${esc(data.p.invoiceNo)}</title><style>
/* No page margin: the browser then prints no header or footer (date, title, web address, page number). */
@page{size:A4;margin:0}
body{margin:0 auto;max-width:720px;padding:14mm 12mm;-webkit-print-color-adjust:exact;print-color-adjust:exact}${INVOICE_CSS}</style></head><body>${invoiceHtml(data)}</body></html>`;
