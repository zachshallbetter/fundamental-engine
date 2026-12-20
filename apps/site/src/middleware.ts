import { defineMiddleware } from 'astro:middleware';
import { slashInternalLinks } from './lib/trailing-slash.mjs';

// Every rendered page leaves with its internal links in the canonical, trailing-slash form (#1323).
// The site is static, so this runs once per page at build time (and per request in `astro dev`).
export const onRequest = defineMiddleware(async (_context, next) => {
  const response = await next();
  if (!response.headers.get('content-type')?.includes('text/html')) return response;
  return new Response(slashInternalLinks(await response.text()), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
});
