import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inline } from './changelog-inline.ts';

test('changelog resolves repository files from the repository root', () => {
  for (const path of ['android/README.md', 'docs/canonical/api-stability.md',
    'docs/canonical/coupling-discipline.md', 'docs/canonical/deprecation-plan.md',
    'docs/engine-reference/performance.md', 'docs/engine-reference/z-axis.md',
    'docs/meta/README.md', 'docs/meta/releasing.md', './docs/meta/releasing.md#tags']) {
    const target = path.replace(/^\.\//, '');
    assert.equal(inline('[read](' + path + ')'),
      '<a href="https://github.com/zachshallbetter/fundamental-engine/blob/main/' + target + '">read</a>');
  }
});

test('site, external and same-page links keep their destinations', () => {
  for (const path of ['/docs/', '/guide.md', '#fixed', 'https://example.org/notes.md', 'mailto:docs@example.org']) {
    assert.equal(inline('[read](' + path + ')'), '<a href="' + path + '">read</a>');
  }
});
