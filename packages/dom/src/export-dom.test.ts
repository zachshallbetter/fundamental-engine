/**
 * The download helpers. They are browser code, so these stub the two globals they touch (`document`
 * and `URL`) and check what a download consists of: one anchor, clicked once and removed, carrying
 * the file name and the right content.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downloadUrl, downloadText, downloadCanvasPng } from './export-dom.ts';

interface Anchor {
  tag: string;
  href: string;
  download: string;
  rel: string;
  clicks: number;
  /** whether the anchor was in the document when it was clicked */
  attachedAtClick: boolean;
}

function withDocument<T>(fn: (state: { anchors: Anchor[]; attached: () => number }) => T): T {
  const g = globalThis as Record<string, unknown>;
  const saved = g.document;
  const anchors: Anchor[] = [];
  const children: unknown[] = [];
  g.document = {
    body: { appendChild: (node: unknown) => void children.push(node) },
    createElement: (tag: string) => {
      const a = {
        tag,
        href: '',
        download: '',
        rel: '',
        clicks: 0,
        attachedAtClick: false,
        click() {
          a.clicks++;
          a.attachedAtClick = children.includes(a);
        },
        remove() {
          children.splice(children.indexOf(a), 1);
        },
      };
      anchors.push(a);
      return a;
    },
  };
  try {
    return fn({ anchors, attached: () => children.length });
  } finally {
    if (saved === undefined) delete g.document;
    else g.document = saved;
  }
}

test('downloadUrl clicks one attached anchor carrying the url and file name, then removes it', () => {
  withDocument(({ anchors, attached }) => {
    downloadUrl('data:text/plain,hi', 'note.txt');
    assert.equal(anchors.length, 1);
    const a = anchors[0]!;
    assert.equal(a.tag, 'a');
    assert.equal(a.href, 'data:text/plain,hi');
    assert.equal(a.download, 'note.txt');
    assert.equal(a.rel, 'noopener');
    assert.equal(a.clicks, 1);
    assert.equal(a.attachedAtClick, true, 'a detached anchor does not download in every browser');
    assert.equal(attached(), 0, 'nothing is left in the document');
  });
});

test('downloadText downloads the text as a blob of the given type and releases the url afterwards', async () => {
  const created: Blob[] = [];
  const revoked: string[] = [];
  const realCreate = URL.createObjectURL;
  const realRevoke = URL.revokeObjectURL;
  URL.createObjectURL = (b: Blob) => (created.push(b), `blob:test/${created.length}`);
  URL.revokeObjectURL = (u: string) => void revoked.push(u);
  try {
    const anchors = withDocument((s) => {
      downloadText('<svg/>', 'field.svg');
      downloadText('a,b', 'rows.csv', 'text/csv');
      return s.anchors;
    });
    assert.deepEqual(
      anchors.map((a) => [a.href, a.download, a.clicks]),
      [
        ['blob:test/1', 'field.svg', 1],
        ['blob:test/2', 'rows.csv', 1],
      ],
    );
    assert.equal(created[0]!.type, 'image/svg+xml', 'svg is the default type');
    assert.equal(await created[0]!.text(), '<svg/>');
    assert.equal(created[1]!.type, 'text/csv');
    assert.deepEqual(revoked, ['blob:test/1', 'blob:test/2'], 'each url is released after its click');
  } finally {
    URL.createObjectURL = realCreate;
    URL.revokeObjectURL = realRevoke;
  }
});

test('downloadCanvasPng downloads the canvas as a png, named field.png unless told otherwise', () => {
  const asked: string[] = [];
  const canvas = {
    toDataURL: (type: string) => (asked.push(type), 'data:image/png;base64,AAAA'),
  } as unknown as HTMLCanvasElement;
  withDocument(({ anchors }) => {
    downloadCanvasPng(canvas);
    downloadCanvasPng(canvas, 'shot.png');
    assert.deepEqual(asked, ['image/png', 'image/png']);
    assert.deepEqual(
      anchors.map((a) => [a.href, a.download]),
      [
        ['data:image/png;base64,AAAA', 'field.png'],
        ['data:image/png;base64,AAAA', 'shot.png'],
      ],
    );
  });
});
