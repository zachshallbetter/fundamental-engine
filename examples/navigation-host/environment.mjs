// What a measurement was taken on, so a committed result can be read against its conditions.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import os from 'node:os';

/** `sources` are the files measured; their hash pins the code independently of the commit. */
export function environment(sources = []) {
  const core = JSON.parse(readFileSync(new URL('./node_modules/@fundamental-engine/core/package.json', import.meta.url)));
  const git = (...args) => execFileSync('git', args, { cwd: new URL('.', import.meta.url), encoding: 'utf8' }).trim();
  return {
    takenAt: new Date().toISOString(),
    core: core.version,
    baseRevision: git('rev-parse', 'HEAD'),
    sourceSha256: sources.reduce((h, f) => h.update(readFileSync(new URL(f, import.meta.url))), createHash('sha256')).digest('hex'),
    sources,
    node: process.version,
    cpu: os.cpus()[0].model,
    cores: os.cpus().length,
    memoryGiB: Math.round(os.totalmem() / 2 ** 30),
    os: `${os.platform()} ${os.release()}`,
    loadavg: os.loadavg().map((n) => Math.round(n * 10) / 10),
  };
}
