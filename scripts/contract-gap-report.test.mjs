import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareContractReports, REPORT_VERSION } from './contract-gap-report.mjs';

const routes = ['/', '/docs'];
const baseRevision = 'a'.repeat(40), headRevision = 'b'.repeat(40);
const report = (revision, pages = { '/': { total: 0 }, '/docs': { total: 0 } }) =>
  ({ version: REPORT_VERSION, revision, routes, pages });
const base = report(baseRevision), head = report(headRevision);
const compare = (a, b) => compareContractReports(a, b, routes, { base: baseRevision, head: headRevision });

test('measured zero is a pass', () => assert.equal(compare(base, head).verdict, 'passed'));
test('new warnings fail even with incomplete coverage', () => {
  const result = compare(base, report(headRevision, { '/': { total: 2 } }));
  assert.equal(result.verdict, 'failed');
  assert.equal(result.regressions.length, 1);
  assert.equal(result.incomplete.length, 1);
});
test('missing or unreachable routes never become measured zero', () => {
  for (const pages of [{}, { '/': { unreachable: true, total: 0 }, '/docs': { total: 0 } }, { '/': { total: -1 }, '/docs': { total: 0 } }]) {
    assert.equal(compare(base, report(headRevision, pages)).verdict, 'unverified');
  }
});
test('missing baseline, stale revision and incompatible route sets are unverified', () => {
  for (const candidate of [null, { ...base, version: 0 }, { ...base, revision: headRevision }, { ...base, routes: ['/'] }]) {
    assert.equal(compare(candidate, head).verdict, 'unverified');
  }
});
