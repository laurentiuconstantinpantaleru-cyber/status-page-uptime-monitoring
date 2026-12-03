import { dateTimeText } from './time.js';

// Which TLS expiry warning a certificate is due, and what it says (D-010, D-050). Pure, so the
// rules are tested with plain dates (D-004). The dispatcher sends; this only decides and words.

export type TlsThreshold = 30 | 7;

/** A monitor with check_tls and the certificate of its latest check that had one. */
export interface TlsCertificate {
  monitorId: number;
  organizationId: number;
  organization: string;
  monitor: string;
  url: string;
  expiresAt: Date;
}

/**
 * The most urgent threshold reached: 7 from 7 days down to 0, else 30 from 30 days down. Only that
 * one is sent, so a certificate first seen with 5 days left gets the 7-day warning alone. An
 * expired certificate gets none: its check fails and an incident opens.
 */
export function dueThreshold(daysRemaining: number): TlsThreshold | null {
  if (daysRemaining < 0) return null;
  if (daysRemaining <= 7) return 7;
  if (daysRemaining <= 30) return 30;
  return null;
}

/** Plain text, the same for email and Telegram; the expiry date in Romania time (D-049). */
export function tlsWarningMessage(c: TlsCertificate, daysRemaining: number): { subject: string; text: string } {
  const sentence = `The certificate for ${c.monitor} expires in ${daysRemaining} ${daysRemaining === 1 ? 'day' : 'days'}`;
  return {
    subject: `[TLS] ${sentence}`,
    text: [
      `${sentence}.`,
      `Expires: ${dateTimeText(c.expiresAt)}`,
      `URL: ${c.url}`,
      `Organization: ${c.organization}`,
    ].join('\n'),
  };
}
