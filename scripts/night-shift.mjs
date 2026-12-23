import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { appendEvent } from '../src/checkpoint.mjs';
import { renderMorningReport, summarizeShift } from '../src/morning-report.mjs';
import { investigateSavedRun } from './investigate.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const slug = /^[a-z0-9][a-z0-9-]{0,50}$/;

function readPlan(plan, shiftId, configDir) {
  if (!plan || !Array.isArray(plan.jobs) || !plan.jobs.length) throw Error('Add at least one job to the plan');
  const seen = new Set();
  return plan.jobs.map(job => {
    if (!job || !slug.test(job.id ?? '') || !Number.isInteger(job.afterSeconds) ||
        (job.repairOnFailure !== undefined && typeof job.repairOnFailure !== 'boolean') ||
        job.afterSeconds < 0 || job.afterSeconds > 86400) throw Error('Invalid job ID or delay (0–86400 seconds)');
    let args, runId, receipt, resume = false;
    if (job.kind === 'baseline' && typeof job.config === 'string' && job.config.trim()) {
      runId = `${shiftId}-${job.id}`;
      args = ['src/baseline.ts', resolve(configDir, job.config), runId];
      receipt = 'baseline.json';
    } else if (job.kind === 'vnc-repair' && (job.runId === undefined || uuid.test(job.runId))) {
      resume = job.runId !== undefined;
      runId = job.runId ?? randomUUID();
      args = ['cases/vernacular-vnc/repair.mjs', ...(resume ? [runId] : [])];
      receipt = 'repair.json';
    } else throw Error(`Invalid configuration for job ${job.id}`);
    if (seen.has(job.id) || seen.has(`run:${runId}`)) throw Error(`Duplicate job or repair run ${job.id}`);
    seen.add(job.id);
    seen.add(`run:${runId}`);
    return { id: job.id, kind: job.kind, afterSeconds: job.afterSeconds, args, runId, receipt, resume,
      repairOnFailure: job.kind === 'baseline' && job.repairOnFailure !== false };
  }).sort((a, b) => a.afterSeconds - b.afterSeconds);
}

async function readCheckpoint(dir, shiftId, jobs, minimumSeconds) {
  const raw = await readFile(join(dir, 'events.ndjson'), 'utf8');
  if (!raw.endsWith('\n')) throw Error('Shift log ends with an incomplete entry');
  const events = raw.trimEnd().split('\n').map(line => JSON.parse(line));
  const start = events[0];
  if (start?.type !== 'shift_started' || start.shiftId !== shiftId || start.jobs.length !== jobs.length ||
      jobs.some((job, index) => job.id !== start.jobs[index].id || job.kind !== start.jobs[index].kind ||
        job.afterSeconds !== start.jobs[index].afterSeconds ||
        (job.kind === 'vnc-repair' ? !uuid.test(start.jobs[index].runId) || (job.resume && job.runId !== start.jobs[index].runId) :
          job.runId !== start.jobs[index].runId))) throw Error('The shift plan does not match the saved log');
  if (events.some(event => event.type === 'shift_finished')) throw Error('This shift already finished');
  const done = events.filter(event => event.type === 'job_finished');
  if (done.length === jobs.length || done.some((event, index) => event.job !== jobs[index].id)) {
    throw Error('Expected a partially completed queue in its original order');
  }
  if (events.some(event => event.type === 'job_started' && !done.some(result => result.job === event.job))) {
    throw Error('The last job was interrupted. Check its receipt before resuming the queue');
  }
  const pending = jobs.slice(done.length).map((job, index) => ({ ...job, runId: start.jobs[done.length + index].runId }));
  // Run the next job immediately and space the remaining jobs across this new active period.
  const firstOffset = pending[0].afterSeconds;
  const span = pending.at(-1).afterSeconds - firstOffset;
  const duration = Math.max(minimumSeconds, span);
  for (const job of pending) {
    job.afterSeconds = span ? Math.round((job.afterSeconds - firstOffset) * duration / span) : duration;
    if (job.resume) job.args[1] = job.runId;
  }
  return { start, done, pending, lastRecordedAt: events.at(-1).at };
}

async function runJob(job) {
  const receiptPath = join(root, 'runs', job.runId, job.receipt);
  let before;
  if (job.resume) {
    try { before = await readFile(receiptPath, 'utf8'); }
    catch (error) { return { status: 'setup_error', reason: `Cannot read existing repair receipt (${error.code})` }; }
    if (JSON.parse(before).status === 'verified') return { status: 'already_verified', receiptPath };
  }
  const env = { ...process.env };
  delete env.FPR_RUN_ID;
  if (job.kind === 'vnc-repair' && !job.resume) env.FPR_RUN_ID = job.runId;
  if (job.kind === 'baseline') delete env.SONAR_TOKEN;
  const outcome = await new Promise(done => {
    const child = spawn(process.execPath, job.args, { cwd: root, env, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
    child.once('error', error => done({ error: error.code }));
    child.once('close', (exitCode, signal) => done({ exitCode, signal }));
  });
  const raw = await readFile(receiptPath, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!raw || raw === before) return { status: 'execution_error', ...outcome };
  const receipt = JSON.parse(raw);
  const expected = job.kind === 'baseline' ? ['passed', 'command_failed'] : ['verified', 'blocked'];
  const valid = receipt.runId === job.runId && expected.includes(receipt.status) &&
    outcome.exitCode === ({ passed: 0, command_failed: 1, verified: 0, blocked: 2 })[receipt.status];
  return { status: valid ? receipt.status : 'execution_error', ...outcome, receiptPath,
    ...(job.kind === 'baseline' && { baselineSha: receipt.commit }) };
}

async function main() {
  const [configArg, shiftId, mode, minimum, extra] = process.argv.slice(2);
  const minimumSeconds = Number(minimum ?? 0);
  if (!configArg || !/^[a-z0-9][a-z0-9-]{0,23}$/.test(shiftId ?? '') || extra ||
      (mode !== undefined && mode !== '--resume') || !Number.isInteger(minimumSeconds) ||
      minimumSeconds < 0 || minimumSeconds > 86400) {
    throw Error('Usage: npm run night-shift -- <plan.json> <shift-id> [--resume [minimum-active-seconds]]');
  }
  const configPath = resolve(configArg);
  const jobs = readPlan(JSON.parse(await readFile(configPath, 'utf8')), shiftId, dirname(configPath));
  const dir = join(root, 'runs', `shift-${shiftId}`);
  const pidPath = join(dir, 'runner.pid');
  const pausePath = join(dir, 'pause.flag');
  const checkpoint = mode ? await readCheckpoint(dir, shiftId, jobs, minimumSeconds) : null;
  if (!checkpoint) {
    await mkdir(dirname(dir), { recursive: true });
    await mkdir(dir);
  }
  await writeFile(pidPath, JSON.stringify({ pid: process.pid, shiftId, script: 'scripts/night-shift.mjs', startedAt: new Date().toISOString() }, null, 2) + '\n');
  const clearPid = () => rm(pidPath, { force: true }).catch(() => {});
  const started = performance.now();
  const segmentStartedAt = new Date().toISOString();
  const results = checkpoint ? checkpoint.done.map(({ at, type, ...result }) => result) : [];
  const pending = checkpoint?.pending ?? jobs;
  const schedule = pending.map(({ id, kind, afterSeconds, runId }) => ({ id, kind, afterSeconds, runId }));
  await appendEvent(dir, checkpoint ? 'shift_resumed' : 'shift_started', {
    shiftId, jobs: schedule,
    ...(checkpoint && { lastRecordedAt: checkpoint.lastRecordedAt, completedJobsReused: results.length }),
  });
  for (const job of pending) {
    await delay(Math.max(0, job.afterSeconds * 1000 - (performance.now() - started)));
    if (existsSync(pausePath)) {
      await appendEvent(dir, 'shift_paused', { shiftId, nextJob: job.id, completedJobs: results.map(r => r.job), reason: 'Paused at safe boundary before starting next job.' });
      await clearPid();
      console.log(`Shift paused before ${job.id}. Run with --resume to continue.`);
      return;
    }
    await appendEvent(dir, 'job_started', { job: job.id, runId: job.runId });
    let outcome;
    try { outcome = await runJob(job); }
    catch (error) { outcome = { status: 'execution_error', reason: error.code ?? error.message }; }
    if (job.kind === 'baseline' && outcome.status !== 'passed' && outcome.receiptPath) {
      try {
        const report = await investigateSavedRun(job.runId, job.repairOnFailure);
        outcome.investigation = { status: report.status, diagnosis: report.diagnosis.kind,
          reason: report.diagnosis.reason, repairRunId: report.repairRunId, reportPath: report.reportPath };
      } catch (error) {
        outcome.investigation = { status: 'investigation_error', reason: error.code ?? error.message };
      }
    }
    const result = { job: job.id, kind: job.kind, runId: job.runId, ...outcome };
    results.push(result);
    await appendEvent(dir, 'job_finished', result);
  }
  const elapsedSeconds = Math.floor((performance.now() - started) / 1000);
  const summary = { shiftId, startedAt: checkpoint?.start.at ?? segmentStartedAt, segmentStartedAt,
    finishedAt: new Date().toISOString(), elapsedSeconds, jobs: results };
  await writeFile(join(dir, 'summary.tmp'), JSON.stringify(summary, null, 2) + '\n');
  await rename(join(dir, 'summary.tmp'), join(dir, 'summary.json'));
  const receipts = {};
  for (const result of results) {
    const repairRunId = result.kind === 'vnc-repair' ? result.runId : result.investigation?.repairRunId;
    if (!repairRunId || !uuid.test(repairRunId) || receipts[repairRunId]) continue;
    const content = await readFile(join(root, 'runs', repairRunId, 'repair.json'), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (content) receipts[repairRunId] = JSON.parse(content);
  }
  const morning = summarizeShift(summary, receipts);
  await writeFile(join(dir, 'morning-report.tmp'), JSON.stringify(morning, null, 2) + '\n');
  await rename(join(dir, 'morning-report.tmp'), join(dir, 'morning-report.json'));
  await writeFile(join(dir, 'morning-report.md.tmp'), renderMorningReport(morning));
  await rename(join(dir, 'morning-report.md.tmp'), join(dir, 'morning-report.md'));
  await appendEvent(dir, 'shift_finished', { elapsedSeconds, jobs: results.length });
  await clearPid();
  console.log(`Shift finished. Evidence saved under ${dir}`);
  if (results.some(result => ['setup_error', 'execution_error'].includes(result.status))) process.exitCode = 2;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
