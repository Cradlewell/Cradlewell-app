// Razorpay payments (Orders API + Standard Checkout). Keys in .env.local: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET
// (Test mode keys start rzp_test_; Live keys rzp_live_). Without them the app keeps its simulated payment.
// How a payment goes: the server prices the booking and makes a Razorpay order -> the app opens Razorpay Checkout ->
// the app sends back Razorpay's answer -> the server checks its signature and the payment with Razorpay, then books.
// If the booking cannot be made after the money was taken, the payment is refunded straight away.
// Tests point the API at a local stand-in: CRADLEWELL_RAZORPAY_TEST_URL=http://localhost:5195/v1
import { createHmac, timingSafeEqual } from 'node:crypto';

export const razorpayOn = () => !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
const API = () => process.env.CRADLEWELL_RAZORPAY_TEST_URL || 'https://api.razorpay.com/v1';

async function rzp(path, init = {}) {
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
  let r;
  try {
    r = await fetch(`${API()}${path}`, { ...init, headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000) });
  } catch {
    throw Object.assign(new Error('Could not reach the payment service. Please try again.'), { status: 502 });
  }
  const out = await r.json().catch(() => ({}));
  if (!r.ok) {
    console.error(`Razorpay ${init.method ?? 'GET'} ${path.split('/').slice(0, 2).join('/')}: ${r.status} ${String(out.error?.description ?? '').slice(0, 120)}`);
    throw Object.assign(new Error('The payment service refused this request. Please try again.'), { status: 502 });
  }
  return out;
}

// amount in paise. receipt: up to 40 characters, our own reference.
export const createOrder = (amount, receipt, notes) => rzp('/orders', { method: 'POST', body: JSON.stringify({ amount, currency: 'INR', receipt: receipt.slice(0, 40), notes }) });
export const fetchPayment = (id) => rzp(`/payments/${encodeURIComponent(id)}`);
export const orderPayments = (orderId) => rzp(`/orders/${encodeURIComponent(orderId)}/payments`).then((r) => r.items ?? []);
export const capturePayment = (id, amount) => rzp(`/payments/${encodeURIComponent(id)}/capture`, { method: 'POST', body: JSON.stringify({ amount, currency: 'INR' }) });
export const refundPayment = (id, notes = {}) => rzp(`/payments/${encodeURIComponent(id)}/refund`, { method: 'POST', body: JSON.stringify({ notes }) });

// Checkout's answer is genuine when its signature is the HMAC of "order_id|payment_id" with our key secret.
export function signatureOk(orderId, paymentId, signature) {
  const want = createHmac('sha256', process.env.RAZORPAY_KEY_SECRET ?? '').update(`${orderId}|${paymentId}`).digest('hex');
  const got = String(signature ?? '');
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

// How the family paid, for receipts ("UPI", "Card", ...).
// The bank's own reference for a payment, as on the customer's bank statement or UPI app:
// UPI: RRN; net banking: bank transaction ID; card: authorisation code; wallet: transaction ID.
export const paymentRef = (p) => {
  const a = p.acquirer_data ?? {};
  return String(a.rrn ?? a.upi_transaction_id ?? a.bank_transaction_id ?? a.auth_code ?? a.transaction_id ?? '').slice(0, 40) || null;
};
export const methodLabel = (m) => ({ upi: 'UPI', card: 'Card', netbanking: 'Net banking', wallet: 'Wallet', emi: 'EMI', paylater: 'Pay later' }[m] ?? 'Online');
