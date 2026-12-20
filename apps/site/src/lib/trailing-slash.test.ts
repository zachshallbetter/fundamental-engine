/**
 * The one resolver for the site's URL form (#1323).
 *
 * The rule is small and the cost of getting it wrong is silent: a link that gains a slash it should
 * not have (a file, an external URL) 404s, and one that misses the slash it should have costs every
 * reader a redirect. So the cases below are the ones the site's own links actually contain.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withTrailingSlash, slashInternalLinks } from './trailing-slash.mjs';
import { redirectMap, LEGACY_REDIRECTS } from './docs-redirects.mjs';

test('a route gains the slash; a route that has it is unchanged', () => {
  assert.equal(withTrailingSlash('/docs/api'), '/docs/api/');
  assert.equal(withTrailingSlash('/docs/api/'), '/docs/api/');
  assert.equal(withTrailingSlash('/'), '/');
});

test('a fragment or query stays after the slash', () => {
  assert.equal(withTrailingSlash('/patterns#navigation-current'), '/patterns/#navigation-current');
  assert.equal(withTrailingSlash('/lab?force=attract'), '/lab/?force=attract');
  assert.equal(withTrailingSlash('/lab?a=1#b'), '/lab/?a=1#b');
  assert.equal(withTrailingSlash('/docs/api/#force-attract'), '/docs/api/#force-attract');
  // a dot in the fragment or query does not make the path a file
  assert.equal(withTrailingSlash('/docs/api#v0.12.0'), '/docs/api/#v0.12.0');
});

test('a file keeps its exact path', () => {
  for (const f of ['/llms.txt', '/rss.xml', '/favicon.svg', '/fonts/fonts.css', '/og/docs/api.png', '/writings.json'])
    assert.equal(withTrailingSlash(f), f);
  assert.equal(withTrailingSlash('/llms.txt#top'), '/llms.txt#top');
});

test('anything that is not a root-relative path is returned as given', () => {
  for (const h of ['https://github.com/zachshallbetter', '//cdn.example.com/x', '#how', 'mailto:a@b.co', 'docs/api', ''])
    assert.equal(withTrailingSlash(h), h);
});

test('every static redirect target the build emits resolves to a slashed route', () => {
  // dynamic targets (`/patterns/[id]`) stay as written: astro.config.mjs matches them to a route by name
  const targets = [...Object.values(redirectMap()), ...Object.values(LEGACY_REDIRECTS)].filter((to) => !to.includes('['));
  for (const to of targets) {
    const path = withTrailingSlash(to).split(/[?#]/)[0]!;
    assert.ok(path.endsWith('/'), `${to} → ${withTrailingSlash(to)}`);
  }
});

test('anchors are rewritten in a document; nothing else is', () => {
  const html = [
    '<link rel="stylesheet" href="/fonts/fonts.css"><link rel="icon" href="/favicon.svg">',
    '<a href="/docs">Docs</a> <a class="x" href="/docs/api#force-attract" data-k="1">api</a>',
    "<a href='/tour'>tour</a> <a href=\"/llms.txt\">llms</a> <a href=\"https://github.com/x\">gh</a>",
    '<a href="#how">how</a> <a href="/">home</a> <a href="/evidence/">ev</a>',
    '<map><area shape="rect" href="/lab"></map>',
    '<pre><code>&lt;a href=&quot;/docs&quot;&gt;</code></pre>',
    '<script>const index=[{"href":"/docs/api"}]</script>',
  ].join('\n');
  assert.equal(
    slashInternalLinks(html),
    [
      '<link rel="stylesheet" href="/fonts/fonts.css"><link rel="icon" href="/favicon.svg">',
      '<a href="/docs/">Docs</a> <a class="x" href="/docs/api/#force-attract" data-k="1">api</a>',
      "<a href='/tour/'>tour</a> <a href=\"/llms.txt\">llms</a> <a href=\"https://github.com/x\">gh</a>",
      '<a href="#how">how</a> <a href="/">home</a> <a href="/evidence/">ev</a>',
      '<map><area shape="rect" href="/lab/"></map>',
      '<pre><code>&lt;a href=&quot;/docs&quot;&gt;</code></pre>',
      '<script>const index=[{"href":"/docs/api"}]</script>',
    ].join('\n'),
  );
});

test('rewriting is idempotent', () => {
  const once = slashInternalLinks('<a href="/docs/api#x">a</a><a href="/patterns">p</a>');
  assert.equal(slashInternalLinks(once), once);
});

test('the host redirects the slash-less form: vercel.json sets trailingSlash', () => {
  const cfg = JSON.parse(readFileSync(new URL('../../../../vercel.json', import.meta.url), 'utf8'));
  assert.equal(cfg.trailingSlash, true);
});
