import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { legalPage } from '../server/legal-pages.mjs';

describe('public legal pages', () => {
  it('the privacy, terms, refund and delete-account pages carry the app\'s own text, escaped, with the contact details', () => {
    const privacy = legalPage('/privacy');
    expect(privacy).toContain('<h1>Privacy Policy</h1>');
    expect(privacy).toContain('Razorpay');
    expect(privacy).toContain('Digital Personal Data Protection Act');
    expect(privacy).toContain('care@cradlewell.com');
    expect(privacy).not.toContain("baby's information"); // apostrophes are escaped
    expect(legalPage('/terms/')).toContain('<h1>Terms and Conditions</h1>');
    expect(legalPage('/refund-policy')).toContain('rescheduled at most 2 times');
    expect(legalPage('/delete-account')).toContain('Profile &gt; Delete Account');
    expect(legalPage('/admin')).toBe(null);
  });
});
