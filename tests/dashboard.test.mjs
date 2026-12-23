import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

test('dashboard reads a queued shift and a verified repair from saved evidence', async t => {
  const shift = `test-${randomUUID().slice(0, 8)}`;
  const runId = randomUUID();
  const baselineId = `${shift}-failed`;
  const shiftDir = join(root, 'runs', `shift-${shift}`);
  const runDir = join(root, 'runs', runId);
  const baselineDir = join(root, 'runs', baselineId);
  await mkdir(runDir, { recursive: true });
  await mkdir(baselineDir, { recursive: true });
  t.after(() => Promise.all([shiftDir, runDir, baselineDir].map(path => rm(path, { recursive: true, force: true }))));

  const child = fork('scripts/dashboard.mjs', [shift, '0'], { cwd: root, silent: true, execArgv: [] });
  const exited = once(child, 'exit');
  t.after(async () => { if (child.connected) child.disconnect(); await exited; });
  const [stdout] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  const url = stdout.toString().trim().split('Dashboard: ')[1];
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  const snapshot = async () => (await fetch(`${url}/api/shift`)).json();

  assert.deepEqual((await snapshot()).jobs, []);
  await mkdir(shiftDir);
  const at = new Date().toISOString();
  const sha = 'a'.repeat(40);
  const log = [
    { type: 'shift_started', at, jobs: [{ id: 'repair', kind: 'vnc-repair', runId, afterSeconds: 0 },
      { id: 'next', kind: 'baseline', afterSeconds: 30 },
      { id: 'failed', kind: 'baseline', runId: baselineId, afterSeconds: 1 }] },
    { type: 'job_started', at, job: 'repair', runId },
    { type: 'job_finished', at, job: 'repair', status: 'verified' },
    { type: 'job_started', at, job: 'failed', runId: baselineId },
    { type: 'job_finished', at, job: 'failed', status: 'command_failed', investigation: {
      status: 'repair_verified', diagnosis: 'assertion_failed', reason: 'VNC shutdown lost the interrupt flag.', repairRunId: runId } },
  ];
  await writeFile(join(shiftDir, 'events.ndjson'), log.map(entry => JSON.stringify(entry)).join('\n') + '\n');
  await writeFile(join(runDir, 'repair.json'), JSON.stringify({ status: 'verified', steps: {
    repair: { candidate: sha }, replay: { passed: 86, testedSha: sha }, verify: { gate: 'OK', sha },
  } }));
  await writeFile(join(runDir, 'tirion-attempt-1.json'), JSON.stringify({ draft: 'Thread.currentThread().interrupt();' }));
  await writeFile(join(shiftDir, 'morning-report.json'), JSON.stringify({ shiftId: shift, totals: {
    repairsVerified: 1, setupErrors: 0, failuresReported: 0, repairsBlocked: 0 }, jobs: [] }));
  await writeFile(join(baselineDir, 'baseline.json'), JSON.stringify({ status: 'command_failed',
    commit: 'b'.repeat(40), stdout: '[ERROR] Tests run: 1, Failures: 1, Errors: 0, Skipped: 0' }));
  const state = await snapshot();
  assert.equal(state.jobs[1].status, 'queued');
  assert.equal(state.jobs[2].status, 'command_failed');
  assert.equal(state.jobs[2].investigation.status, 'repair_verified');
  assert.equal(state.jobs[2].linkedRepair.repair.sonar.sha, sha);
  assert.equal(state.morning.totals.repairsVerified, 1);
  assert.deepEqual(state.outcomes, { repairsVerified: 1, checksPassed: 0, setupErrors: 0, rejectedControls: 0 });
  assert.ok(Array.isArray(state.repairs) && state.repairs.length >= 1);
  assert.equal(state.controls.enabled, false);
  assert.equal(state.controls.isHistorical, true);
  // Historical shifts must refuse control actions.
  const controlRes = await fetch(`${url}/api/shift/control`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ shift, action: 'pause' }),
  });
  assert.equal(controlRes.status, 403);
  assert.equal(state.jobs[0].repair.sonar.gate, 'OK');
  assert.equal(state.jobs[0].repair.sonar.sha, state.jobs[0].repair.replay.testedSha);
  assert.equal(state.jobs[0].attempts[0].text, 'Thread.currentThread().interrupt();');
  const resumedAt = new Date(Date.parse(at) + 60000).toISOString();
  const resumed = { type: 'shift_resumed', at: resumedAt, jobs: [{ id: 'next', afterSeconds: 5 }] };
  await writeFile(join(shiftDir, 'events.ndjson'), [...log, resumed].map(entry => JSON.stringify(entry)).join('\n') + '\n');
  const after = await snapshot();
  assert.equal(after.resumedAt, resumedAt);
  assert.equal(after.jobs[0].status, 'verified');
  assert.equal(after.jobs[1].scheduledAt, new Date(Date.parse(resumedAt) + 5000).toISOString());
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await fetch(`${url}/package.json`)).status, 404);
  assert.equal((await fetch(`${url}/api/shift`, { method: 'POST' })).status, 405);
  const hostStatus = await new Promise((resolve, reject) => {
    get(`${url}/api/shift`, { headers: { host: 'example.test' } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(hostStatus, 403);
});

test('dashboard serves /api/shifts, repair cards with patch diffs, and enforces control guards', async t => {
  const shift = `ctrl-${randomUUID().slice(0, 8)}`;
  const repairId = `${shift}-vnc`;
  const ctrlId = `${shift}-neg`;
  const checkId = `${shift}-chk`;
  const shiftDir = join(root, 'runs', `shift-${shift}`);
  const repairDir = join(root, 'runs', repairId);
  const ctrlDir = join(root, 'runs', ctrlId);
  const checkDir = join(root, 'runs', checkId);
  await Promise.all([shiftDir, repairDir, ctrlDir, checkDir].map(d => mkdir(d, { recursive: true })));
  t.after(() => Promise.all([shiftDir, repairDir, ctrlDir, checkDir].map(p => rm(p, { recursive: true, force: true }))));

  const at = new Date().toISOString();
  const sha = 'c'.repeat(40);
  await writeFile(join(shiftDir, 'control.json'), JSON.stringify({ controllable: true, isRehearsal: true, shiftId: shift }));
  await writeFile(join(shiftDir, 'events.ndjson'), [
    { type: 'shift_started', at, shiftId: shift, jobs: [
      { id: 'vnc-fix', kind: 'vnc-repair', runId: repairId, afterSeconds: 0 },
      { id: 'neg-ctrl', kind: 'negative-control', runId: ctrlId, afterSeconds: 0, isDemoControl: true },
      { id: 'chk-ok', kind: 'baseline-check', runId: checkId, afterSeconds: 0 },
    ] },
    { type: 'job_started', at, job: 'vnc-fix', runId: repairId },
    { type: 'stage_started', at, job: 'vnc-fix', runId: repairId, stage: 'repair' },
    { type: 'job_finished', at, job: 'vnc-fix', kind: 'vnc-repair', runId: repairId, status: 'verified_rehearsal' },
    { type: 'job_started', at, job: 'neg-ctrl', runId: ctrlId },
    { type: 'job_finished', at, job: 'neg-ctrl', kind: 'negative-control', runId: ctrlId, status: 'rejected_as_expected', isDemoControl: true },
    { type: 'job_started', at, job: 'chk-ok', runId: checkId },
    { type: 'job_finished', at, job: 'chk-ok', kind: 'baseline-check', runId: checkId, status: 'passed' },
  ].map(e => JSON.stringify(e)).join('\n') + '\n');
  await writeFile(join(repairDir, 'repair.json'), JSON.stringify({
    runId: repairId, status: 'verified_rehearsal', isRehearsal: true,
    steps: {
      discover: { sha: 'd'.repeat(40), issueKey: 'KEY1', lineNumber: 81 },
      repair: { candidate: sha, changedFiles: ['ClientEventHandler.java'] },
      replay: { testedSha: sha, passed: 86 },
      verify: { sha, gate: 'OK' },
    },
  }));
  await writeFile(join(repairDir, 'change.patch'), '--- a/F.java\n+++ b/F.java\n@@ -1 +1 @@\n+Thread.currentThread().interrupt();\n');
  await writeFile(join(ctrlDir, 'control.json'), JSON.stringify({
    status: 'rejected_as_expected',
    steps: {
      reproduce: { note: 'bad patch' },
      candidate_check: { reason: 'rejected bad patch' },
      sonar_guard: { reason: 'rejected stale sha' },
    },
  }));
  await writeFile(join(checkDir, 'control.json'), JSON.stringify({ status: 'passed', steps: { verify_saved_suite: { note: 'ok' } } }));

  const child = fork('scripts/dashboard.mjs', [shift, '0'], { cwd: root, silent: true, execArgv: [] });
  const exited = once(child, 'exit');
  t.after(async () => { if (child.connected) child.disconnect(); await exited; });
  const [stdout] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  const url = stdout.toString().trim().split('Dashboard: ')[1];

  const shiftsRes = await (await fetch(`${url}/api/shifts`)).json();
  assert.ok(shiftsRes.shifts.some(s => s.id === shift && s.controllable === true));

  const snap = await (await fetch(`${url}/api/shift?shift=${shift}`)).json();
  assert.ok(snap.repairs.some(r => r.id === 'vnc-fix' && r.code?.diff?.includes('Thread.currentThread().interrupt()')));
  assert.ok(snap.repairs.some(r => r.id === 'neg-ctrl' && r.badge === 'Rejected as expected'));
  assert.equal(snap.controls.enabled, true);

  // Invalid shift ID returns 400
  assert.equal((await fetch(`${url}/api/shift?shift=BAD!ID`)).status, 400);
  const badAction = await fetch(`${url}/api/shift/control`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ shift, action: 'invalid' }),
  });
  assert.equal(badAction.status, 400);

  // Pause writes pause.flag cleanly
  const pauseRes = await fetch(`${url}/api/shift/control`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ shift, action: 'pause' }),
  });
  assert.equal(pauseRes.status, 200);

  // Unplug with no running PID returns 409
  const unplugIdle = await fetch(`${url}/api/shift/control`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ shift, action: 'unplug' }),
  });
  assert.equal(unplugIdle.status, 409);

  // Duplicate start on existing shift returns 409
  const dupStart = await fetch(`${url}/api/shift/control`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ shift, action: 'start-rehearsal' }),
  });
  assert.equal(dupStart.status, 409);
});
