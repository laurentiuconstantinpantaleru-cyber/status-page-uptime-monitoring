import { describe, expect, it } from 'vitest';
import { dueThreshold, tlsWarningMessage, type TlsCertificate } from '../../src/shared/tls-warning.js';

// Which TLS warning a certificate is due and what it says (D-010, D-049, D-050). Pure: plain dates.

const at = (iso: string) => new Date(`${iso}Z`);

const certificate = (over: Partial<TlsCertificate> = {}): TlsCertificate => ({
  monitorId: 7,
  organizationId: 1,
  organization: 'Campus projects',
  monitor: 'Bookings API',
  url: 'https://api.bookings.example/health',
  expiresAt: at('2027-01-15T12:00:00'),
  ...over,
});

describe('dueThreshold', () => {
  it('nothing above 30 days, the 30-day warning from 30 days down to 8, the 7-day one from 7 days down to 0', () => {
    expect(dueThreshold(31)).toBeNull();
    expect(dueThreshold(30)).toBe(30);
    expect(dueThreshold(8)).toBe(30);
    expect(dueThreshold(7)).toBe(7);
    expect(dueThreshold(0)).toBe(7);
  });

  it('only the most urgent threshold: first seen with 5 days left, it is the 7-day warning alone', () => {
    expect(dueThreshold(5)).toBe(7);
  });

  it('an expired certificate is no warning (the check fails and an incident opens)', () => {
    expect(dueThreshold(-1)).toBeNull();
  });
});

describe('tlsWarningMessage', () => {
  it('starts with a plain sentence, then the expiry date in Romania time (winter: EET)', () => {
    const m = tlsWarningMessage(certificate(), 30);

    expect(m.subject).toBe('[TLS] The certificate for Bookings API expires in 30 days');
    expect(m.text.split('\n')).toEqual([
      'The certificate for Bookings API expires in 30 days.',
      'Expires: 2027-01-15 14:00 EET',
      'URL: https://api.bookings.example/health',
      'Organization: Campus projects',
    ]);
  });

  it('a summer expiry date is shown in EEST', () => {
    const m = tlsWarningMessage(certificate({ expiresAt: at('2027-07-15T12:00:00') }), 7);

    expect(m.text.split('\n')[1]).toBe('Expires: 2027-07-15 15:00 EEST');
  });

  it('one day is "1 day"', () => {
    const m = tlsWarningMessage(certificate(), 1);

    expect(m.subject).toBe('[TLS] The certificate for Bookings API expires in 1 day');
    expect(m.text.split('\n')[0]).toBe('The certificate for Bookings API expires in 1 day.');
  });
});
