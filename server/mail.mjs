// Email through any SMTP mailbox (Hostinger email, Gmail with an app password, Brevo, Zoho…), set in .env.local:
//   SMTP_HOST=smtp.hostinger.com  SMTP_PORT=465  SMTP_USER=care@cradlewell.com  SMTP_PASS=…  MAIL_FROM="Cradlewell <care@cradlewell.com>"
// Used for the admin dashboard's "Forgot password?" link. Test servers (CRADLEWELL_MAIL_TEST=1) send nothing: mails go
// to outbox, which the tests read.
import nodemailer from 'nodemailer';

const testing = () => process.env.CRADLEWELL_MAIL_TEST === '1';
export const mailOn = () => testing() || !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
export const outbox = [];

let transport = null;
export async function sendMail({ to, subject, text }) {
  if (testing()) { outbox.push({ to, subject, text }); return; }
  const port = Number(process.env.SMTP_PORT || 465);
  transport ??= nodemailer.createTransport({ host: process.env.SMTP_HOST, port, secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } });
  await transport.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text });
}
