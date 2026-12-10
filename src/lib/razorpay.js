// Razorpay Standard Checkout: Razorpay's own payment screen (UPI, cards, net banking, wallets). The app never sees
// card or bank details. Answers Razorpay's { orderId, paymentId, signature }, which the server checks before booking.
// Closed without paying: rejects with { dismissed: true }. A test can set window.Razorpay to stand in for Razorpay.
const SRC = 'https://checkout.razorpay.com/v1/checkout.js';
let loading = null;
function load() {
  if (window.Razorpay) return Promise.resolve();
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SRC; s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { loading = null; reject(new Error('Could not open the payment screen. Check your internet connection and try again.')); };
    document.head.appendChild(s);
  });
  return loading;
}

export async function openCheckout(order) {
  await load();
  return new Promise((resolve, reject) => {
    const rzp = new window.Razorpay({
      key: order.keyId, order_id: order.orderId, amount: order.amount, currency: order.currency,
      name: order.name, description: order.description, prefill: order.prefill,
      theme: { color: '#5878DF' },
      webview_intent: true, // inside the phone app: lets UPI open GPay, PhonePe, etc.
      handler: (r) => resolve({ orderId: r.razorpay_order_id, paymentId: r.razorpay_payment_id, signature: r.razorpay_signature }),
      modal: { ondismiss: () => reject(Object.assign(new Error('Payment cancelled. You have not been charged.'), { dismissed: true })), confirm_close: true },
    });
    // A failed try (e.g. a declined card): Razorpay's screen stays open so the family can try another way.
    rzp.on?.('payment.failed', () => {});
    rzp.open();
  });
}
