import { IMAGES, css, render, type HeaderView } from '../page.js';
import { text } from '../../shared/text.js';
import { MAX_TERM, searchDocs, type DocSection } from './search.js';

const CSS = css('docs.css');

/** The sections of DS-p26-docs, in order; their text lives in `src/shared/text.ts` (D-055). */
const SECTIONS: DocSection[] = text.docs.sections.map(({ id, title, html }) => ({
  id,
  title,
  // Each heading gets its feature icon, decorative: the heading's text names the section.
  html: html.replace(`<h2 id="${id}-title">`, `<h2 id="${id}-title"><img class="feat-icon" src="${IMAGES.feature[id]}" alt="" width="32" height="32">`),
}));

/** The public header (D-048), with Docs current. */
const HEADER: HeaderView = {
  brandHref: '/status',
  links: [
    { label: text.header.status, href: '/status', current: false },
    { label: text.header.api, href: '/api', current: false },
    { label: text.header.docs, href: '/docs', current: true },
  ],
};

/** The docs page, filtered by `q` on the server (no script, D-024). */
export function renderDocsPage(q: string): string {
  const { term, sections } = searchDocs(SECTIONS, q);
  return render('docs.html', { css: CSS, header: HEADER, term, sections, countText: text.docs.count(sections.length), maxTerm: MAX_TERM });
}
