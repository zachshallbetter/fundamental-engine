/**
 * ONE URL FORM FOR EVERY PAGE (#1323).
 *
 * The static build writes each page to `<route>/index.html`, and the canonical tag and the sitemap
 * both name it with a trailing slash. Internal links were authored without one, so a crawler met
 * every page first on a URL the page itself does not declare. Links are authored in several hundred
 * places (markup, nav data, markdown, generated catalogs), and their slash-less spelling doubles as
 * a lookup key in the docs nav, the search index and the visited-route memory. So the form is not
 * changed at each authoring site. It is resolved here, once:
 *
 *   · `src/middleware.ts` passes every rendered page through `slashInternalLinks`;
 *   · `astro.config.mjs` passes every redirect target through `withTrailingSlash`;
 *   · `vercel.json` sets `trailingSlash: true`, so the host answers the slash-less form with a 308.
 *
 * `.mjs` rather than `.ts` on purpose: `astro.config.mjs` imports it directly.
 */

/** A last path segment that ends in an extension names a file, which has no slashed form. */
const FILE = /\.[a-z0-9]+$/i;

/**
 * The canonical spelling of a site-internal path. Anything that is not a root-relative path (an
 * absolute URL, `//host`, `#fragment`, `mailto:`) is returned as given; so is a file and a path
 * that already ends in a slash. A query or fragment is kept after the slash.
 *
 * @param {string} href
 * @returns {string}
 */
export function withTrailingSlash(href) {
  if (!href.startsWith('/') || href.startsWith('//')) return href;
  const cut = href.search(/[?#]/);
  const path = cut === -1 ? href : href.slice(0, cut);
  const rest = cut === -1 ? '' : href.slice(cut);
  if (path.endsWith('/') || FILE.test(path)) return href;
  return `${path}/${rest}`;
}

/** `href` on an `<a>` or `<area>`, double- or single-quoted, as the renderer and the page scripts write it. */
const ANCHOR_HREF = /(<a(?:rea)?\b[^>]*?\shref=)(["'])(\/[^"']*)\2/gi;

/**
 * Rewrite the internal links of a rendered HTML document to their canonical spelling. Only anchor
 * `href`s are touched: stylesheets, scripts, images and fonts are files and already exact.
 *
 * @param {string} html
 * @returns {string}
 */
export function slashInternalLinks(html) {
  return html.replace(ANCHOR_HREF, (_, head, quote, href) => `${head}${quote}${withTrailingSlash(href)}${quote}`);
}
