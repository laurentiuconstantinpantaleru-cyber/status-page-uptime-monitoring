import { css, render, type HeaderView } from '../page.js';

const CSS = css('api-docs.css');

/** The public header (D-048), with API current. */
const HEADER: HeaderView = {
  brandHref: '/status',
  links: [
    { label: 'Status', href: '/status', current: false },
    { label: 'API', href: '/api', current: true },
    { label: 'Docs', href: '/docs', current: false },
  ],
};

/** DS-p26-api-docs: static text about the API and the badge (C-004). */
export function renderApiDocsPage(): string {
  return render('api-docs.html', { css: CSS, header: HEADER, title: 'API and status badge' });
}
