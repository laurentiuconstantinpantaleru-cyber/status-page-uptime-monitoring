import type { Clock } from '../../shared/clock.js';
import { dueThreshold, tlsWarningMessage, type TlsCertificate, type TlsThreshold } from '../../shared/tls-warning.js';
import { tlsDaysRemaining } from '../../worker/check.js';
import { mailErrorFields, mailErrorLog, mailErrorText, type Mailer } from '../mail.js';
import type { Contact, TelegramClient } from './dispatcher.js';

// TLS expiry warnings (D-010, D-050), sent in the same 30-second run as the incident alerts and
// through the same channels. One row per (monitor, expiry date, threshold, contact) in
// tls_warnings is claimed before a send (PATTERN-013), so each warning reaches each primary
// contact once per certificate, also across restarts; a renewed certificate has a new date.

/** One warning: a certificate (known by its expiry date) at one threshold. */
export interface TlsWarningKey {
  monitorId: number;
  expiresAt: Date;
  threshold: TlsThreshold;
}

export interface TlsWarningStore {
  /** Monitors with check_tls, each with the certificate of its latest check that had one. */
  certificates(): Promise<TlsCertificate[]>;
  /** The organization's primary contacts. */
  contacts(orgId: number): Promise<Contact[]>;
  /** True when this caller may send the warning now (as `AlertStore.claim`). Creates the row the first time. */
  claim(key: TlsWarningKey, contactId: number, now: Date): Promise<boolean>;
  markSent(key: TlsWarningKey, contactId: number, now: Date): Promise<void>;
  /** Gives the claim back after a failed send, with what may be stored of the error. */
  release(key: TlsWarningKey, contactId: number, error: string, nextTryAt: Date | null): Promise<void>;
}

export interface TlsWarningDeps {
  clock: Clock;
  store: TlsWarningStore;
  /** Null without SMTP settings: email contacts wait until there is one. */
  mailer: Mailer | null;
  /** Null without TELEGRAM_BOT_TOKEN: Telegram contacts wait until there is one. */
  telegram: TelegramClient | null;
  log: (message: string, error?: unknown) => void;
}

async function sendOne(deps: TlsWarningDeps, c: TlsCertificate, key: TlsWarningKey, contact: Contact): Promise<void> {
  const { store, clock, mailer, telegram, log } = deps;
  const client = contact.channel === 'email' ? mailer : telegram;
  if (client === null) return;
  const now = clock.now();
  if (!(await store.claim(key, contact.id, now))) return;
  try {
    const message = tlsWarningMessage(c, tlsDaysRemaining(c.expiresAt, now));
    if (contact.channel === 'email') await mailer!.send({ to: [contact.address], subject: message.subject, text: message.text, attachments: [] });
    else await telegram!.send(contact.address, `${message.subject}\n\n${message.text}`);
  } catch (error) {
    const retryAfterS = (error as { retryAfterS?: unknown })?.retryAfterS;
    const nextTryAt = typeof retryAfterS === 'number' ? new Date(now.getTime() + retryAfterS * 1000) : null;
    await store.release(key, contact.id, mailErrorText(mailErrorFields(error)), nextTryAt);
    log(`${key.threshold}-day TLS warning for monitor ${c.monitorId} to contact ${contact.id} (${contact.channel}) failed; it is tried again`, mailErrorLog(error));
    return;
  }
  await store.markSent(key, contact.id, now);
}

export async function dispatchTlsWarnings(deps: TlsWarningDeps): Promise<void> {
  const { store, clock, log } = deps;
  for (const c of await store.certificates()) {
    const threshold = dueThreshold(tlsDaysRemaining(c.expiresAt, clock.now()));
    if (threshold === null) continue;
    const key: TlsWarningKey = { monitorId: c.monitorId, expiresAt: c.expiresAt, threshold };
    try {
      for (const contact of await store.contacts(c.organizationId)) await sendOne(deps, c, key, contact);
    } catch (error) {
      log(`TLS warnings for monitor ${c.monitorId} failed`, mailErrorLog(error));
    }
  }
}
