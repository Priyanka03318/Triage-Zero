import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const exec = promisify(execFile);

test('resuming a shift keeps the completed job and resumes only the remaining queue', async t => {
  const shiftId = `test-${randomUUID().slice(0, 8)}`;
  const runId = randomUUID();
  const dir = join(root, 'runs', `shift-${shiftId}`);
  const repairDir = join(root, 'runs', runId);
  await mkdir(dir, { recursive: true });
  await mkdir(repairDir);
  t.after(() => Promise.all([dir, repairDir].map(path => rm(path, { recursive: true, force: true }))));
  const jobs = [{ id: 'baseline', kind: 'baseline', config: 'unused.json', afterSeconds: 0 },
    { id: 'repair', kind: 'vnc-repair', runId, afterSeconds: 1 }];
  const at = new Date(Date.now() - 120000).toISOString();
  const log = [{ type: 'shift_started', at, shiftId, jobs: [{ ...jobs[0], runId: `${shiftId}-baseline` }, jobs[1]] },
    { type: 'job_started', at, job: 'baseline' }, { type: 'job_finished', at, job: 'baseline', status: 'passed' }];
  await writeFile(join(dir, 'events.ndjson'), log.map(entry => JSON.stringify(entry)).join('\n') + '\n');
  await writeFile(join(dir, 'plan.json'), JSON.stringify({ jobs }));
  await writeFile(join(repairDir, 'repair.json'), JSON.stringify({ status: 'verified' }));
  await exec(process.execPath, ['scripts/night-shift.mjs', join(dir, 'plan.json'), shiftId, '--resume'], { cwd: root });
  const summary = JSON.parse(await readFile(join(dir, 'summary.json'), 'utf8'));
  const morning = JSON.parse(await readFile(join(dir, 'morning-report.json'), 'utf8'));
  const trace = (await readFile(join(dir, 'events.ndjson'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(summary.jobs.map(job => job.status), ['passed', 'already_verified']);
  assert.equal(morning.shiftId, shiftId);
  assert.equal(morning.totals.jobs, 2);
  assert.equal(summary.startedAt, at);
  assert.ok(Date.parse(summary.segmentStartedAt) > Date.parse(at));
  assert.deepEqual(trace.filter(event => event.type === 'job_started').map(event => event.job), ['baseline', 'repair']);
  assert.equal(trace.find(event => event.type === 'shift_resumed').completedJobsReused, 1);
});
