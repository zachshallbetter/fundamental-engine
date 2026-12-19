/**
 * Decode the HTML entities third-party APIs ship in plain-text fields (#1324).
 *
 * Stack Exchange and Hacker News (Algolia) return titles, names and comment text entity-encoded.
 * The evidence pages render those fields as text, so an undecoded `&quot;` reaches the reader as
 * six literal characters. This turns the entities back into the characters they stand for and
 * returns a plain string: callers interpolate it as text, never as markup, so a decoded `<` is a
 * character on the page and not a tag.
 *
 * One pass over the input, so an escaped ampersand cannot produce a second entity to decode:
 * `&amp;lt;` becomes the text `&lt;`, not `<`. Anything that is not a known entity is left as it is.
 */
const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

const ENTITY = /&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi;

const fromCodePoint = (code: number, raw: string): string =>
  code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : raw;

export function decodeEntities(s: string): string {
  return s.replace(ENTITY, (raw, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
    if (hex !== undefined) return fromCodePoint(parseInt(hex, 16), raw);
    if (dec !== undefined) return fromCodePoint(Number(dec), raw);
    return NAMED[(name as string).toLowerCase()] ?? raw;
  });
}
