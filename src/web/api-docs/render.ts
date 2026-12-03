import { css, render, type HeaderView } from '../page.js';
import { text } from '../../shared/text.js';

const CSS = css('api-docs.css');

/** The public header (D-048), with API current. */
const HEADER: HeaderView = {
  brandHref: '/status',
  links: [
    { label: text.header.status, href: '/status', current: false },
    { label: text.header.api, href: '/api', current: true },
    { label: text.header.docs, href: '/docs', current: false },
  ],
};

/** DS-p26-api-docs: static text about the API and the badge (C-004). */
export function renderApiDocsPage(): string {
  return render('api-docs.html', { css: CSS, header: HEADER, title: text.apiDocs.title });
}
