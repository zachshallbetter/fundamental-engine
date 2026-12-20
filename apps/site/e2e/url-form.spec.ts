import { test, expect } from "./fixtures";
import { withTrailingSlash } from "../src/lib/trailing-slash.mjs";
import { LEGACY_REDIRECTS } from "../src/lib/docs-redirects.mjs";

// ONE URL FORM PER PAGE (#1323), asserted against the BUILT site.
//
// src/lib/trailing-slash.test.ts covers the resolver. This spec covers what the resolver is for:
// every page the sitemap lists declares a canonical equal to its sitemap entry, and every internal
// link on it is spelled the same way, so a crawler never reaches a page on a URL the page does not
// declare. It walks the sitemap over plain HTTP (no rendering), so a new page is covered the day it
// ships. The host's 308 for the slash-less form is `trailingSlash` in vercel.json; `astro preview`
// does not apply it, so it is asserted in the unit test, not here.

const ANCHOR_HREF = /<a(?:rea)?\b[^>]*?\shref=(["'])(\/[^"']*)\1/gi;
const CANONICAL = /<link rel="canonical" href="([^"]*)"/;

test("every sitemap page links to canonical URLs and declares its own", async ({ request }) => {
  const sitemap = await (await request.get("/sitemap-0.xml")).text();
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
  expect(locs.length).toBeGreaterThan(50);

  const wrongLinks: string[] = [];
  const wrongCanonicals: string[] = [];
  for (const loc of locs) {
    const path = new URL(loc).pathname;
    expect(path.endsWith("/"), `sitemap entry ${loc}`).toBe(true);
    const html = await (await request.get(path)).text();
    const canonical = html.match(CANONICAL)?.[1];
    if (canonical !== loc) wrongCanonicals.push(`${path} declares ${canonical}`);
    for (const m of html.matchAll(ANCHOR_HREF)) {
      const href = m[2]!;
      if (withTrailingSlash(href) !== href) wrongLinks.push(`${path} links ${href}`);
    }
  }
  expect(wrongCanonicals, "pages whose canonical differs from their sitemap entry").toEqual([]);
  expect([...new Set(wrongLinks)], "internal links not in canonical form").toEqual([]);
});

test("a redirect stub names its target in canonical form", async ({ request }) => {
  const [from, to] = Object.entries(LEGACY_REDIRECTS).find(([r]) => !r.includes("["))!;
  const html = await (await request.get(`${from}/`)).text();
  expect(html).toContain(`url=${withTrailingSlash(to)}"`);
  expect(html.match(CANONICAL)?.[1]).toBe(new URL(withTrailingSlash(to), "https://fundamentalengine.com").href);
});
