/**
 * The entity decoder behind the evidence pages' third-party text (#1324).
 *
 * Two things are guarded. The reader must see the characters the source meant, and the committed
 * snapshots must come out clean: the last two tests run the decoder over the real `inbox.json` and
 * `threads.json`, so a new snapshot carrying an entity this decoder does not know fails here
 * instead of on the page.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeEntities } from './decode-entities.ts';

const data = (name: string) =>
  JSON.parse(readFileSync(new URL(`../data/examples/${name}.json`, import.meta.url), 'utf8'));

const LEFTOVER = /&(?:#x[0-9a-f]+|#\d+|quot|apos|lt|gt|amp|nbsp);/i;

test('decodes quoted, angle-bracket and apostrophe entities', () => {
  assert.equal(
    decodeEntities('Why does &quot;ERR_BLOCKED_BY_CLIENT&quot; fire for &lt;script&gt; when it isn&#39;t blocked?'),
    'Why does "ERR_BLOCKED_BY_CLIENT" fire for <script> when it isn\'t blocked?',
  );
});

test('decodes decimal and hex numeric references, in either case', () => {
  assert.equal(decodeEntities('it&#39;s &#x27;here&#X27; a&#x2F;b'), "it's 'here' a/b");
  assert.equal(decodeEntities('&#128512; &#x1F600;'), '😀 😀');
});

test('decodes in one pass: an escaped ampersand does not yield a second entity', () => {
  assert.equal(decodeEntities('&amp;lt;b&amp;gt;'), '&lt;b&gt;');
  assert.equal(decodeEntities('Tom &amp; Jerry'), 'Tom & Jerry');
});

test('leaves raw UTF-8 text untouched', () => {
  const s = 'How can Chrome’s viewer handle “naïve” 日本語 — and émojis 🎉?';
  assert.equal(decodeEntities(s), s);
});

test('leaves unknown names, bare ampersands and invalid code points as written', () => {
  assert.equal(decodeEntities('AT&T &bogus; a && b &#0; &#xD800; &#99999999;'), 'AT&T &bogus; a && b &#0; &#xD800; &#99999999;');
});

test('returns a string with no markup of its own', () => {
  const out = decodeEntities('&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(typeof out, 'string');
  assert.equal(out, '<img src=x onerror=alert(1)>');
});

test('the committed inbox snapshot decodes clean, and it does carry entities', () => {
  const items: { title: string; author: string }[] = data('inbox').items;
  assert.ok(items.some((it) => LEFTOVER.test(it.title)), 'the snapshot no longer exercises the decoder');
  for (const it of items) {
    assert.doesNotMatch(decodeEntities(it.title), LEFTOVER, `title of ${it.title}`);
    assert.doesNotMatch(decodeEntities(it.author), LEFTOVER, `author ${it.author}`);
  }
});

test('the committed threads snapshot decodes clean', () => {
  const threads = data('threads');
  assert.doesNotMatch(decodeEntities(threads.story.title), LEFTOVER);
  for (const c of threads.comments as { text: string; author: string }[]) {
    assert.doesNotMatch(decodeEntities(c.text), LEFTOVER, `comment by ${c.author}`);
  }
});
