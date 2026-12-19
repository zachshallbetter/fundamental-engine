/**
 * `bindFieldNav` follows reduced motion LIVE (audit M7).
 *
 * It used to read the setting once, when it bound, and return `null` if reduced motion was on. A
 * reader who changed the setting with the page open kept whatever they had loaded with. The contract
 * these tests pin: the handle exists either way, `bound` says what is true now, and under reduced
 * motion the links carry nothing this helper wrote.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindFieldNav } from './field-nav.ts';

interface FakeLink extends HTMLAnchorElement {
  attrs: Record<string, string>;
  props: Record<string, string>;
  classes: Set<string>;
}

function fakeLink(href: string, y: number): FakeLink {
  const attrs: Record<string, string> = { href };
  const props: Record<string, string> = {};
  const classes = new Set<string>();
  const el = {
    tagName: 'a',
    isConnected: true,
    attrs,
    props,
    classes,
    getBoundingClientRect: () =>
      ({ left: 0, top: y, width: 100, height: 20, right: 100, bottom: y + 20, x: 0, y }) as DOMRect,
    getAttribute: (k: string) => attrs[k] ?? null,
    setAttribute: (k: string, v: string) => void (attrs[k] = v),
    removeAttribute: (k: string) => void delete attrs[k],
    hasAttribute: (k: string) => k in attrs,
    matches: () => false,
    contains: (other: unknown) => other === el,
    classList: { add: (c: string) => void classes.add(c), remove: (c: string) => void classes.delete(c) },
    style: {
      setProperty: (k: string, v: string) => void (props[k] = v),
      removeProperty: (k: string) => void delete props[k],
    },
  };
  return el as unknown as FakeLink;
}

const fakeNav = (links: FakeLink[]): Element =>
  ({
    querySelectorAll: (sel: string) => (sel === 'a[href]' ? links : []) as unknown as NodeListOf<Element>,
  }) as unknown as Element;

/** a `matchMedia` whose answer the test flips, notifying `change` listeners like the browser does */
function withReducedMotion<T>(initial: boolean, run: (set: (on: boolean) => void, listeners: () => number) => T): T {
  const g = globalThis as Record<string, unknown>;
  const prev = g.matchMedia;
  const listeners = new Set<() => void>();
  const list = {
    matches: initial,
    addEventListener: (_: string, cb: () => void) => void listeners.add(cb),
    removeEventListener: (_: string, cb: () => void) => void listeners.delete(cb),
  };
  g.matchMedia = () => list;
  try {
    return run(
      (on) => {
        list.matches = on;
        for (const cb of [...listeners]) cb();
      },
      () => listeners.size,
    );
  } finally {
    if (prev !== undefined) g.matchMedia = prev;
    else delete g.matchMedia;
  }
}

const rig = (): { links: FakeLink[]; nav: Element } => {
  const links = [fakeLink('/docs', 0), fakeLink('/patterns', 30), fakeLink('/lab', 60)];
  return { links, nav: fakeNav(links) };
};
const untouched = (links: FakeLink[]): boolean =>
  links.every((a) => Object.keys(a.attrs).join() === 'href' && a.classes.size === 0 && Object.keys(a.props).length === 0);

test('with motion allowed it binds: the pin and the visited mark are written', () => {
  withReducedMotion(false, () => {
    const { links, nav } = rig();
    const handle = bindFieldNav(nav, 'navigation-current', { pin: links[0], visited: (h) => h === '/lab' });
    assert.ok(handle);
    assert.equal(handle.bound, true);
    assert.equal(links[0]!.attrs['data-field-attention'], '1');
    assert.equal(links[2]!.attrs['data-field-memory'], '1');
    assert.ok(links[2]!.classes.has('nav-visited'));
    handle.destroy();
    assert.equal(handle.bound, false);
    assert.ok(untouched(links), 'destroy leaves the links plain');
  });
});

test('with reduced motion on at bind time it returns a handle that has written nothing', () => {
  withReducedMotion(true, () => {
    const { links, nav } = rig();
    const handle = bindFieldNav(nav, 'navigation-current', { pin: links[0], visited: () => true });
    assert.ok(handle, 'a handle, not null: the setting can still change');
    assert.equal(handle.bound, false);
    assert.ok(untouched(links));
    handle.destroy();
  });
});

test('it follows the setting while the page is open, in both directions', () => {
  withReducedMotion(true, (set, listeners) => {
    const { links, nav } = rig();
    const handle = bindFieldNav(nav, 'navigation-current', { pin: links[0], visited: (h) => h === '/lab' })!;
    assert.equal(handle.bound, false);

    set(false); // the reader allows motion
    assert.equal(handle.bound, true);
    assert.equal(links[0]!.attrs['data-field-attention'], '1');
    assert.ok(links[2]!.classes.has('nav-visited'));

    set(true); // and asks for reduced motion again
    assert.equal(handle.bound, false);
    assert.ok(untouched(links), 'the links are plain again');

    set(false);
    assert.equal(handle.bound, true);

    assert.equal(listeners(), 1);
    handle.destroy();
    assert.equal(listeners(), 0, 'destroy removes the listener');
    set(true);
    set(false);
    assert.equal(handle.bound, false, 'a destroyed binding does not come back');
    assert.ok(untouched(links));
  });
});

test('a pinned answer is not followed: true returns null, false stays bound', () => {
  withReducedMotion(false, (set, listeners) => {
    const a = rig();
    assert.equal(bindFieldNav(a.nav, 'navigation-current', { reducedMotion: true }), null);
    assert.ok(untouched(a.links));

    const b = rig();
    const handle = bindFieldNav(b.nav, 'navigation-current', { pin: b.links[0], reducedMotion: false })!;
    assert.equal(listeners(), 0, 'no listener when the answer is pinned');
    set(true);
    assert.equal(handle.bound, true);
    handle.destroy();
  });
});

test('nothing to bind is still null: no links, or an unknown pattern id', () => {
  withReducedMotion(false, () => {
    assert.equal(bindFieldNav(fakeNav([]), 'navigation-current'), null);
    assert.equal(bindFieldNav(rig().nav, 'no-such-pattern'), null);
  });
});
