import { readFile, rename, writeFile } from 'node:fs/promises';
import { basename, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyBaseline } from '../src/failure-investigation.mjs';
import { renderMorningReport, summarizeShift } from '../src/morning-report.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const shiftId = process.argv[2];
if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(shiftId ?? '') || process.argv.length !== 3) {
  throw Error('Usage: npm run report -- <shift-id>');
}

function safeChildPath(baseDir, segment) {
  const safe = basename(segment);
  const baseResolved = resolve(baseDir);
  const target = resolve(baseResolved, safe);
  if (safe !== segment || !target.startsWith(baseResolved + sep)) {
    throw Error('Invalid path segment.');
  }
  return target;
}

const runsRoot = resolve(root, 'runs');
const readJson = async (baseDir, fileName) => JSON.parse(await readFile(safeChildPath(baseDir, fileName), 'utf8'));
const dir = safeChildPath(runsRoot, `shift-${shiftId}`);
const summary = await readJson(dir, 'summary.json');
if (summary.shiftId !== shiftId) throw Error('Shift summary ID mismatch');
const jobs = await Promise.all(summary.jobs.map(async job => {
  if (job.kind !== 'baseline') return job;
  const baseline = await readJson(safeChildPath(runsRoot, job.runId), 'baseline.json');
  if (job.investigation || job.status !== 'command_failed') return { ...job, baselineSha: baseline.commit };
  const diagnosis = classifyBaseline(baseline);
  return { ...job, baselineSha: baseline.commit,
    investigation: { status: 'reported', diagnosis: diagnosis.kind, reason: diagnosis.reason } };
}));
const receipts = {};
for (const job of jobs) {
  const runId = job.kind === 'vnc-repair' ? job.runId : job.investigation?.repairRunId;
  if (!runId || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(runId) || receipts[runId]) continue;
  receipts[runId] = await readJson(safeChildPath(runsRoot, runId), 'repair.json');
}
const report = summarizeShift({ ...summary, jobs }, receipts);
const jsonTmp = safeChildPath(dir, 'morning-report.json.tmp');
const jsonFinal = safeChildPath(dir, 'morning-report.json');
const mdTmp = safeChildPath(dir, 'morning-report.md.tmp');
const mdFinal = safeChildPath(dir, 'morning-report.md');
await writeFile(jsonTmp, JSON.stringify(report, null, 2) + '\n');
await rename(jsonTmp, jsonFinal);
await writeFile(mdTmp, renderMorningReport(report));
await rename(mdTmp, mdFinal);
console.log(`Report saved: ${mdFinal}`);
