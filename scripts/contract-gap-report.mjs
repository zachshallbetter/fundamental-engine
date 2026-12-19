export const REPORT_VERSION = 1;

// A comparison is complete only when both reports measured every expected route.
export function compareContractReports(base, head, routes, revisions = {}) {
  const incomplete = [];
  const regressions = [];
  const totals = {};
  for (const [side, report] of [['base', base], ['head', head]]) {
    if (!report || report.version !== REPORT_VERSION || !Array.isArray(report.routes) ||
        JSON.stringify(report.routes) !== JSON.stringify(routes) ||
        typeof report.revision !== 'string' || !/^[0-9a-f]{40}$/.test(report.revision) ||
        (revisions[side] && report.revision !== revisions[side])) {
      incomplete.push(`${side}: missing or incompatible report identity`);
      continue;
    }
    totals[side] = {};
    for (const route of routes) {
      const page = report.pages?.[route];
      if (!page || page.unreachable || !Number.isSafeInteger(page.total) || page.total < 0) {
        incomplete.push(`${side}: ${route} not measured`);
      } else {
        totals[side][route] = page.total;
      }
    }
  }
  for (const route of routes) {
    const before = totals.base?.[route], after = totals.head?.[route];
    if (before !== undefined && after !== undefined && after > before) {
      regressions.push({ path: route, baseTotal: before, headTotal: after });
    }
  }
  return { verdict: regressions.length ? 'failed' : incomplete.length ? 'unverified' : 'passed', incomplete, regressions };
}
