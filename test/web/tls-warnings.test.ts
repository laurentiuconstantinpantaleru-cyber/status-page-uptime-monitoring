import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../src/shared/clock.js';
import type { TlsCertificate } from '../../src/shared/tls-warning.js';
import type { Contact, TelegramClient } from '../../src/web/alerts/dispatcher.js';
import { dispatchTlsWarnings, type TlsWarningKey, type TlsWarningStore } from '../../src/web/alerts/tls.js';
import type { Mail, Mailer } from '../../src/web/mail.js';

// TLS expiry warnings (D-010, D-050), on a FakeClock: never a sleep (D-004). The fake store keeps
// its rows as the database does, so a new run, or a run after a restart, sees what went out.

const at = (iso: string) => new Date(`${iso}Z`);
const DAY = 24 * 60 * 60 * 1000;
const EXPIRES = at('2027-01-15T12:00:00');
const daysBefore = (expires: Date, days: number) => new Date(expires.getTime() - days * DAY);

const CONTACTS: (Contact & { organizationId: number; priority: 'primary' | 'secondary' })[] = [
  { id: 1, organizationId: 1, priority: 'primary', name: 'Ana', channel: 'email', address: 'ana@a.test' },
  { id: 2, organizationId: 1, priority: 'primary', name: 'Ops chat', channel: 'telegram', address: '-1001234' },
  { id: 3, organizationId: 1, priority: 'secondary', name: 'Bogdan', channel: 'email', address: 'bogdan@a.test' },
  { id: 4, organizationId: 2, priority: 'primary', name: 'Other org', channel: 'email', address: 'x@b.test' },
];

interface Row { sendingAt: Date | null; sentAt: Date | null; lastError: string | null; nextTryAt: Date | null }

function fakeStore(certificates: TlsCertificate[], contacts = CONTACTS) {
  const rows = new Map<string, Row>();
  const key = (k: TlsWarningKey, c: number) => `${k.monitorId}/${k.expiresAt.toISOString()}/${k.threshold}/${c}`;
  const store: TlsWarningStore & { rows: typeof rows; certificates_: TlsCertificate[] } = {
    rows,
    certificates_: certificates,
    async certificates() {
      return store.certificates_;
    },
    async contacts(orgId) {
      return contacts.filter((c) => c.organizationId === orgId && c.priority === 'primary').map(({ organizationId: _, priority: __, ...c }) => c);
    },
    async claim(k, contactId, now) {
      const id = key(k, contactId);
      const row = rows.get(id) ?? { sendingAt: null, sentAt: null, lastError: null, nextTryAt: null };
      rows.set(id, row);
      if (row.sentAt) return false;
      if (row.nextTryAt && row.nextTryAt > now) return false;
      if (row.sendingAt && now.getTime() - row.sendingAt.getTime() < 10 * 60_000) return false;
      row.sendingAt = now;
      return true;
    },
    async markSent(k, contactId, now) {
      Object.assign(rows.get(key(k, contactId))!, { sentAt: now, sendingAt: null, lastError: null, nextTryAt: null });
    },
    async release(k, contactId, error, nextTryAt) {
      Object.assign(rows.get(key(k, contactId))!, { sendingAt: null, lastError: error, nextTryAt });
    },
  };
  return store;
}

const cert = (over: Partial<TlsCertificate> = {}): TlsCertificate => ({
  monitorId: 7, organizationId: 1, organization: 'Campus projects', monitor: 'Bookings API',
  url: 'https://api.bookings.example/health', expiresAt: EXPIRES, ...over,
});

function fakeMailer(fail = 0): Mailer & { sent: Mail[] } {
  let fails = fail;
  const m = {
    sent: [] as Mail[],
    async send(mail: Mail) {
      if (fails > 0) {
        fails -= 1;
        throw Object.assign(new Error('550 <ana@a.test> rejected'), { code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO', rejected: ['ana@a.test'] });
      }
      m.sent.push(mail);
      return { accepted: mail.to.length };
    },
  };
  return m;
}

function fakeTelegram(errors: Error[] = []): TelegramClient & { sent: { chatId: string; text: string }[] } {
  const t = {
    sent: [] as { chatId: string; text: string }[],
    async send(chatId: string, text: string) {
      const error = errors.shift();
      if (error) throw error;
      t.sent.push({ chatId, text });
    },
  };
  return t;
}

const quiet = () => {};
const deps = (store: TlsWarningStore, clock: FakeClock, mailer: Mailer | null, telegram: TelegramClient | null, log: (m: string, e?: unknown) => void = quiet) =>
  ({ clock, store, mailer, telegram, log });

describe('dispatchTlsWarnings (D-010, D-050)', () => {
  it('nothing with 31 days left; at 30 days one warning to each primary contact, by email and Telegram', async () => {
    const clock = new FakeClock(daysBefore(EXPIRES, 31));
    const store = fakeStore([cert()]);
    const mailer = fakeMailer();
    const telegram = fakeTelegram();

    await dispatchTlsWarnings(deps(store, clock, mailer, telegram));
    expect(mailer.sent).toEqual([]);
    expect(telegram.sent).toEqual([]);

    clock.advance(DAY);
    await dispatchTlsWarnings(deps(store, clock, mailer, telegram));

    expect(mailer.sent.map((m) => m.to)).toEqual([['ana@a.test']]);
    expect(mailer.sent[0].subject).toBe('[TLS] Certificatul pentru Bookings API expiră în 30 de zile');
    expect(mailer.sent[0].text.split('\n').slice(0, 2)).toEqual([
      'Certificatul pentru Bookings API expiră în 30 de zile.',
      'Expiră: 2027-01-15 14:00 EET',
    ]);
    expect(mailer.sent[0].attachments).toEqual([]);
    expect(telegram.sent.map((m) => m.chatId)).toEqual(['-1001234']);
    expect(telegram.sent[0].text.startsWith('[TLS] Certificatul pentru Bookings API expiră în 30 de zile\n\nCertificatul pentru')).toBe(true);
  });

  it('at 7 days the second warning goes out', async () => {
    const clock = new FakeClock(daysBefore(EXPIRES, 30));
    const store = fakeStore([cert()]);
    const mailer = fakeMailer();

    await dispatchTlsWarnings(deps(store, clock, mailer, null));
    clock.advance(22 * DAY);
    await dispatchTlsWarnings(deps(store, clock, mailer, null));
    expect(mailer.sent).toHaveLength(1);

    clock.advance(DAY);
    await dispatchTlsWarnings(deps(store, clock, mailer, null));

    expect(mailer.sent.map((m) => m.subject)).toEqual([
      '[TLS] Certificatul pentru Bookings API expiră în 30 de zile',
      '[TLS] Certificatul pentru Bookings API expiră în 7 zile',
    ]);
  });

  it('no second warning at the same threshold: every 30 seconds for a day, two runs at once, and after a restart', async () => {
    const clock = new FakeClock(daysBefore(EXPIRES, 30));
    const store = fakeStore([cert()]);
    const mailer = fakeMailer();
    const telegram = fakeTelegram();

    await Promise.all([dispatchTlsWarnings(deps(store, clock, mailer, telegram)), dispatchTlsWarnings(deps(store, clock, mailer, telegram))]);
    for (let i = 0; i < 2 * 60 * 24; i += 1) {
      clock.advance(30_000);
      await dispatchTlsWarnings(deps(store, clock, mailer, telegram));
    }
    // A restart: new clients and a new clock, the same stored rows.
    const after = new FakeClock(new Date(clock.now().getTime() + 5 * 60_000));
    const mailer2 = fakeMailer();
    const telegram2 = fakeTelegram();
    await dispatchTlsWarnings(deps(store, after, mailer2, telegram2));

    expect(mailer.sent).toHaveLength(1);
    expect(telegram.sent).toHaveLength(1);
    expect(mailer2.sent).toEqual([]);
    expect(telegram2.sent).toEqual([]);
  });

  it('a renewed certificate starts the thresholds again: nothing at once, then 30 and 7 days before its own expiry', async () => {
    const clock = new FakeClock(daysBefore(EXPIRES, 7));
    const store = fakeStore([cert()]);
    const mailer = fakeMailer();
    await dispatchTlsWarnings(deps(store, clock, mailer, null));
    expect(mailer.sent.map((m) => m.subject)).toEqual(['[TLS] Certificatul pentru Bookings API expiră în 7 zile']);

    const renewed = new Date(clock.now().getTime() + 90 * DAY);
    store.certificates_ = [cert({ expiresAt: renewed })];
    clock.advance(60_000);
    await dispatchTlsWarnings(deps(store, clock, mailer, null));
    expect(mailer.sent).toHaveLength(1);

    clock.advance(daysBefore(renewed, 31).getTime() - clock.now().getTime());
    await dispatchTlsWarnings(deps(store, clock, mailer, null));
    expect(mailer.sent).toHaveLength(1);
    clock.advance(DAY);
    await dispatchTlsWarnings(deps(store, clock, mailer, null));
    clock.advance(23 * DAY);
    await dispatchTlsWarnings(deps(store, clock, mailer, null));

    expect(mailer.sent.map((m) => m.subject)).toEqual([
      '[TLS] Certificatul pentru Bookings API expiră în 7 zile',
      '[TLS] Certificatul pentru Bookings API expiră în 30 de zile',
      '[TLS] Certificatul pentru Bookings API expiră în 7 zile',
    ]);
  });

  it('first seen with 5 days left, only the 7-day warning goes out, and the 30-day one never follows', async () => {
    const clock = new FakeClock(daysBefore(EXPIRES, 5));
    const store = fakeStore([cert()]);
    const mailer = fakeMailer();

    await dispatchTlsWarnings(deps(store, clock, mailer, null));
    clock.advance(DAY);
    await dispatchTlsWarnings(deps(store, clock, mailer, null));

    expect(mailer.sent.map((m) => m.subject)).toEqual(['[TLS] Certificatul pentru Bookings API expiră în 5 zile']);
  });

  it('a failed send is retried at the next run; no email address reaches the log or last_error', async () => {
    const clock = new FakeClock(daysBefore(EXPIRES, 30));
    const store = fakeStore([cert()]);
    const mailer = fakeMailer(1);
    const logged: unknown[] = [];

    await dispatchTlsWarnings(deps(store, clock, mailer, null, (m, e) => logged.push(m, e)));
    expect(store.rows.get(`7/${EXPIRES.toISOString()}/30/1`)).toMatchObject({ sentAt: null, lastError: 'EENVELOPE 550 RCPT TO' });
    expect(JSON.stringify(logged)).not.toContain('@');

    clock.advance(30_000);
    await dispatchTlsWarnings(deps(store, clock, mailer, null));
    expect(mailer.sent.map((m) => m.to)).toEqual([['ana@a.test']]);
  });

  it('Telegram\'s retry_after is honoured: no new try before it', async () => {
    const clock = new FakeClock(daysBefore(EXPIRES, 30));
    const store = fakeStore([cert()]);
    const limited = Object.assign(new Error('Too Many Requests: retry after 90'), { code: 'ETELEGRAM', responseCode: 429, command: 'sendMessage', retryAfterS: 90 });
    const telegram = fakeTelegram([limited]);

    await dispatchTlsWarnings(deps(store, clock, null, telegram));
    clock.advance(60_000);
    await dispatchTlsWarnings(deps(store, clock, null, telegram));
    expect(telegram.sent).toEqual([]);

    clock.advance(30_000);
    await dispatchTlsWarnings(deps(store, clock, null, telegram));
    expect(telegram.sent.map((m) => m.chatId)).toEqual(['-1001234']);
  });

  it('a channel without settings waits: its contacts get the warning once it is configured', async () => {
    const clock = new FakeClock(daysBefore(EXPIRES, 30));
    const store = fakeStore([cert()]);
    const mailer = fakeMailer();

    await dispatchTlsWarnings(deps(store, clock, mailer, null));
    expect(store.rows.has(`7/${EXPIRES.toISOString()}/30/2`)).toBe(false);

    const telegram = fakeTelegram();
    clock.advance(30_000);
    await dispatchTlsWarnings(deps(store, clock, mailer, telegram));
    expect(telegram.sent).toHaveLength(1);
    expect(mailer.sent).toHaveLength(1);
  });
});
