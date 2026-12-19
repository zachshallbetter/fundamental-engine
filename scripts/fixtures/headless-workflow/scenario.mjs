import { run } from './policy.mjs';
import { pathToFileURL } from 'node:url';

export const req = (actor, action, time, revision = 1, scope = 'docs') => ({ actor, action, time, revision, scope });
export const primary = [
  req('author', 'edit', 1, 0), req('author', 'submit', 2), req('reviewer', 'review', 3),
  req('publisher', 'publish', 4, 1, 'production'), req('agent', 'publish', 5),
  req('publisher', 'publish', 13), req('author', 'recover', 14), req('author', 'submit', 15),
  req('reviewer', 'review', 16), req('admin', 'revoke', 17), req('publisher', 'publish', 18),
];
export const success = [ ...primary.slice(0, 3), req('publisher', 'publish', 4), req('author', 'recover', 5) ];
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify({ primary: run(primary), success: run(success) }, null, 2));
}
