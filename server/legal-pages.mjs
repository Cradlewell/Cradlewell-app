// Public web pages for the Privacy Policy, Terms and Conditions, Cancellation & Refund Policy and account deletion,
// for the Play Store listing and anyone without the app. The text is the app's own (src/data/legal.js).
import { LEGAL_UPDATED, PRIVACY, TERMS, REFUNDS } from '../src/data/legal.js';
import { SUPPORT, COMPANY } from '../src/config.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const DELETE = {
  intro: 'You can delete your Cradlewell account and the information that comes with it at any time.',
  sections: [
    ['1. In the app', ['Open the Cradlewell app and sign in.', 'Go to Profile > Delete Account and tap Request account deletion.',
      'Our care team will call you to confirm, finish or cancel any upcoming care, and then delete your account.']],
    ['2. Without the app', `Email ${SUPPORT.email} from the email address on your account, or write from any address and give the mobile number you sign in with. We will confirm by phone before deleting.`],
    ['3. What is deleted', ['Your profile, family details, care addresses and booking history.', 'Your chat messages (these are also deleted automatically 48 hours after they are sent).',
      'Your sign-in and the app\'s link to your phone.']],
    ['4. What we keep', 'Invoices and payment records that the law requires us to keep (for tax and accounting) are kept for the period the law sets, and then deleted.'],
    ['5. How long it takes', 'We delete your account within 30 days of confirming your request.'],
  ],
};

export const LEGAL_PAGES = {
  '/privacy': { title: 'Privacy Policy', doc: PRIVACY },
  '/terms': { title: 'Terms and Conditions', doc: TERMS },
  '/refund-policy': { title: 'Cancellation & Refund Policy', doc: REFUNDS },
  '/delete-account': { title: 'Delete your account', doc: DELETE },
};

export function legalPage(path) {
  const page = LEGAL_PAGES[path.replace(/\/+$/, '') || '/'];
  if (!page) return null;
  const { title, doc } = page;
  const para = (x) => (Array.isArray(x) ? `<ul>${x.map((li) => `<li>${esc(li)}</li>`).join('')}</ul>` : `<p>${esc(x)}</p>`);
  const nav = Object.entries(LEGAL_PAGES).map(([href, p]) => (href === path ? `<b>${esc(p.title)}</b>` : `<a href="${href}">${esc(p.title)}</a>`)).join('');
  return `<!DOCTYPE html>
<html lang="en-IN"><head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)} · Cradlewell</title>
<meta name="description" content="${esc(doc.intro)}" />
<link rel="icon" href="/assets/brand/favicon.png" />
<style>
  body { margin: 0; background: #f7f8fc; color: #1f2333; font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 760px; margin: 0 auto; padding: 32px 20px 56px; }
  header { display: flex; align-items: center; gap: 10px; margin-bottom: 20px; font-weight: 600; font-size: 18px; }
  header img { width: 36px; height: 36px; }
  nav { display: flex; flex-wrap: wrap; gap: 8px 18px; font-size: 14px; margin-bottom: 24px; }
  a { color: #4a5bd4; }
  article { background: #fff; border: 1px solid #e6e8f0; border-radius: 14px; padding: 28px; }
  h1 { font-size: 28px; line-height: 1.25; margin: 0 0 4px; }
  h2 { font-size: 18px; margin: 26px 0 8px; }
  p, ul { margin: 0 0 10px; } ul { padding-left: 20px; } li { margin-bottom: 6px; }
  .muted { color: #636a80; font-size: 14px; }
  @media (max-width: 560px) { article { padding: 20px; } h1 { font-size: 24px; } }
</style>
</head><body><main>
<header><img src="/assets/brand/logo-icon.webp" alt="" />Cradlewell</header>
<nav>${nav}</nav>
<article>
<h1>${esc(title)}</h1>
<p class="muted">Last updated: ${esc(LEGAL_UPDATED)}</p>
<p>${esc(doc.intro)}</p>
${doc.sections.map(([h, ...paras]) => `<section><h2>${esc(h)}</h2>${paras.map(para).join('')}</section>`).join('\n')}
<section><h2>Contact us</h2>
<p>Cradlewell is run by ${esc(COMPANY.legalName)}, ${esc(COMPANY.address.join(', '))}.</p>
<p>Questions, requests about your information and complaints (our grievance contact): <a href="mailto:${esc(SUPPORT.email)}">${esc(SUPPORT.email)}</a>${SUPPORT.phone ? `, ${esc(SUPPORT.phone)}` : ''}, ${esc(SUPPORT.hours)}. We reply within 7 days.</p>
</section>
</article>
</main></body></html>`;
}
