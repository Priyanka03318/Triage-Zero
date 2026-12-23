import assert from 'node:assert/strict';
import test from 'node:test';
import { renderMorningReport, summarizeShift } from '../src/morning-report.mjs';

test('morning report separates a verified code repair from checks and setup errors', () => {
  const source = 'a'.repeat(40);
  const candidate = 'b'.repeat(40);
  const repairId = '0772a693-f1b9-47b8-86f3-b505fd8b96a0';
  const receipt = { runId: repairId, status: 'verified', steps: {
    discover: { sha: source, issueKey: 'issue-1' },
    repair: { candidate, changedFiles: ['src/Example.java'], changePath: 'runs/repair/change.patch' },
    replay: { testedSha: candidate, passed: 86 }, verify: { sha: candidate, gate: 'OK' },
  } };
  const shift = { shiftId: 'sample', startedAt: 'start', finishedAt: 'finish', elapsedSeconds: 21600, jobs: [
    { job: 'repair', kind: 'vnc-repair', runId: repairId, status: 'verified' },
    { job: 'original', kind: 'baseline', runId: 'baseline', status: 'command_failed',
      investigation: { diagnosis: 'assertion_failed', status: 'repair_verified', repairRunId: repairId } },
    { job: 'existing-tests', kind: 'baseline', runId: 'tests', status: 'passed' },
    { job: 'wrong-jdk', kind: 'baseline', runId: 'setup', status: 'command_failed',
      investigation: { diagnosis: 'setup_error', status: 'reported', reason: 'Select JDK 21.' } },
  ] };
  const report = summarizeShift(shift, { [repairId]: receipt });
  assert.deepEqual(report.totals, { jobs: 4, repairsVerified: 1, checksPassed: 1, bugsReproduced: 0,
    setupErrors: 1, failuresReported: 0, repairsBlocked: 0 });
  assert.equal(report.jobs[3].outcome, 'setup_error');
  assert.match(renderMorningReport(report), /src\/Example\.java/);
  assert.match(renderMorningReport(report), /wrong-jdk: setup_error/);

  const related = summarizeShift({ ...shift, jobs: [...shift.jobs,
    { job: 'expected-baseline', kind: 'baseline', runId: 'expected', status: 'command_failed', baselineSha: source }] },
  { [repairId]: receipt });
  assert.equal(related.jobs.at(-1).outcome, 'bug_reproduced');
  assert.equal(related.totals.failuresReported, 0);
  assert.equal(related.totals.repairsVerified, 1);

  receipt.steps.verify.sha = source;
  const invalid = summarizeShift(shift, { [repairId]: receipt });
  assert.equal(invalid.totals.repairsVerified, 0);
  assert.equal(invalid.totals.repairsBlocked, 2);
});
