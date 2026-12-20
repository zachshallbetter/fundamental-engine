/**
 * X-Ray: press the hotkey (default '?') on any page to reveal a live field readout —
 * active bodies, particle count, energy snapshot, and force vector under the cursor.
 * mountXRay(field, host, opts?) returns a teardown function.
 */
import type { FieldHandle } from '@fundamental-engine/core';

export interface XRayOptions {
  /** Key that toggles the overlay. Default '?'. Ignored while focus is in an editable field (input,
   *  textarea, select, contenteditable) or with Ctrl/Meta/Alt held — there it's typing, not a command. */
  hotkey?: string;
  /** Corner to anchor the panel. Default 'bottom-right' */
  position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
}

/** The optional readout capabilities. `sample`/`energy` are on the current FieldHandle, but a host
 *  may pass a reduced facade (a scoped agent view, a port shim), so we probe them without an `any`
 *  cast — a typed structural guard that keeps the panel honest about what the field can report. */
type ForceProbe = (x: number, y: number) => { x: number; y: number };
type EnergyProbe = () => { kinetic: number; thermal: number; total: number };

function forceProbe(field: FieldHandle): ForceProbe | null {
  const fn = (field as Partial<FieldHandle>).sample;
  return typeof fn === 'function' ? (x, y) => fn.call(field, x, y) : null;
}
function energyProbe(field: FieldHandle): EnergyProbe | null {
  const fn = (field as Partial<FieldHandle>).energy;
  return typeof fn === 'function' ? () => fn.call(field) : null;
}

/** An element that takes typed text — the hotkey there is input, not a command. Structural (no DOM
 *  globals), so it holds in a test DOM, an iframe, or a shadow root's retargeted event. */
function isEditable(t: unknown): boolean {
  const el = t as { tagName?: unknown; isContentEditable?: unknown } | null;
  if (!el || typeof el !== 'object') return false;
  if (el.isContentEditable === true) return true;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function mountXRay(field: FieldHandle, container: ParentNode & EventTarget, opts: XRayOptions = {}): () => void {
  const hotkey = opts.hotkey ?? '?';
  const pos = opts.position ?? 'bottom-right';

  // Mount against the container's OWN document, not the global `document` — the field may live in
  // an iframe, a popup window, or a test DOM. `ownerDocument` is null only for a Document node itself,
  // in which case the container IS the document.
  const doc: Document =
    (container as Node).ownerDocument ?? (container as unknown as Document);
  // Resolved at open() time, not here: an SPA router (Astro view transitions, Turbo, …) can replace
  // <body> while the field keeps running, and a parent captured at mount would leave the panel
  // appended to the old, detached body — the hotkey would appear to do nothing.
  const mountParent = (): HTMLElement => doc.body ?? (doc.documentElement as unknown as HTMLElement);

  const sample = forceProbe(field);
  const energy = energyProbe(field);

  let panel: HTMLElement | null = null;
  let rafId: number | null = null;
  let cursorX = 0;
  let cursorY = 0;

  function positionStyle(): string {
    const [v, h] = pos.split('-') as ['top' | 'bottom', 'left' | 'right'];
    return `position:fixed;${v}:16px;${h}:16px;z-index:99999;`;
  }

  // The readout's value nodes, built once per open() and rewritten in place. The panel used to be
  // rebuilt from scratch on every animation frame: about twenty nodes created and dropped per frame
  // for as long as it stayed open.
  let values: { n: HTMLElement; k?: HTMLElement; t?: HTMLElement; fx?: HTMLElement; fy?: HTMLElement } | null = null;

  const value = (color: string): HTMLElement => {
    const b = doc.createElement('b');
    b.style.color = color;
    return b;
  };
  /** write only when the text changed, so an idle field costs no DOM writes at all */
  const setText = (node: HTMLElement | undefined, text: string): void => {
    if (node && node.textContent !== text) node.textContent = text;
  };

  /** Build the panel body via typed nodes. Values are set via textContent, never innerHTML — a
   *  hotkey (or any numeric readout) can never be interpreted as markup. */
  function build(): HTMLElement {
    const inner = doc.createElement('div');
    inner.style.cssText = 'font:11px/1.4 monospace;color:#e2e8f0;padding:12px 14px;min-width:220px';

    const title = doc.createElement('div');
    title.style.cssText = 'color:#a0c4ff;font-weight:700;margin-bottom:8px;letter-spacing:.04em';
    title.textContent = '⊕ FIELD X-RAY';
    inner.append(title);

    values = { n: value('#ffd166') };
    const count = doc.createElement('div');
    count.append(doc.createTextNode('particles'), doc.createTextNode(' '), values.n);
    inner.append(count);
    if (energy) {
      values.k = value('#ffd166');
      values.t = value('#ffd166');
      const line = doc.createElement('div');
      line.append(doc.createTextNode('kinetic '), values.k, doc.createTextNode('  thermal '), values.t);
      inner.append(line);
    }
    if (sample) {
      values.fx = value('#06d6a0');
      values.fy = value('#06d6a0');
      const line = doc.createElement('div');
      line.append(doc.createTextNode('force @ cursor  fx '), values.fx, doc.createTextNode('  fy '), values.fy);
      inner.append(line);
    }

    const hint = doc.createElement('div');
    hint.style.cssText = 'margin-top:6px;color:#718096;font-size:10px';
    // hotkey is interpolated as TEXT — an `<img onerror=…>` hotkey renders as literal characters.
    hint.textContent = `press ${hotkey} to close · move cursor for force probe`;
    inner.append(hint);
    return inner;
  }

  function tick() {
    if (!panel || !values) return;
    setText(values.n, String(field.particleCount()));
    const e = energy?.();
    if (e) {
      setText(values.k, e.kinetic.toFixed(3));
      setText(values.t, e.thermal.toFixed(3));
    }
    const f = sample?.(cursorX, cursorY);
    if (f) {
      setText(values.fx, f.x.toFixed(3));
      setText(values.fy, f.y.toFixed(3));
    }
    rafId = requestAnimationFrame(tick);
  }

  function open() {
    if (panel) return;
    panel = doc.createElement('div');
    panel.setAttribute('data-field-xray', '');
    panel.style.cssText = positionStyle() + 'background:rgba(10,15,28,.88);border:1px solid rgba(160,196,255,.18);border-radius:10px;backdrop-filter:blur(12px);box-shadow:0 8px 32px rgba(0,0,0,.5);';
    panel.append(build());
    mountParent().appendChild(panel);
    tick();
  }

  function close() {
    if (rafId != null) { cancelAnimationFrame(rafId); rafId = null; }
    panel?.remove();
    panel = null;
    values = null;
  }

  function onKey(e: Event) {
    const k = e as KeyboardEvent;
    if (k.key === 'Escape') { close(); return; }
    if (k.key !== hotkey || k.ctrlKey || k.metaKey || k.altKey) return;
    // Typing the hotkey into a field is text, not a command: '?' in a search box, a form, or a
    // contenteditable editor must not toggle the panel.
    if (isEditable(k.target) || isEditable(doc.activeElement)) return;
    panel ? close() : open();
  }

  function onMove(e: Event) {
    cursorX = (e as MouseEvent).clientX;
    cursorY = (e as MouseEvent).clientY;
  }

  container.addEventListener('keydown', onKey as EventListener);
  container.addEventListener('mousemove', onMove as EventListener);

  return () => {
    close();
    container.removeEventListener('keydown', onKey as EventListener);
    container.removeEventListener('mousemove', onMove as EventListener);
  };
}
