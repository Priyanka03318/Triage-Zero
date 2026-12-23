import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTriageReport } from '../src/triage-report.mjs';

test('buildTriageReport builds all 5 stages for a verified repair', () => {
  const report = buildTriageReport({
    id: 'vnc-fix',
    kind: 'repair',
    tone: 'good',
    sonarFinding: { rule: 'java:S2142', issueKey: 'KEY-1', file: 'ClientEventHandler.java', line: 81 },
    baselineAssertion: 'expected true but was false',
    attempts: [{ number: 1, text: 'Thread.currentThread().interrupt();' }],
    passedAfterward: '86 tests passed',
    sonarResult: 'Quality gate: OK',
    candidateSha: 'a'.repeat(40),
    runId: 'run-123',
  }, { decision: 'approved', decidedAt: '2026-12-23T12:00:00Z', note: 'LGTM' });

  assert.equal(report.observe.verdict, 'Real incident');
  assert.equal(report.observe.severity, 'High');
  assert.ok(report.investigate.hypotheses.some(h => h.status === 'confirmed'));
  assert.ok(report.investigate.dependencies.length >= 2);
  assert.ok(report.diagnose.causalChain.length >= 2);
  assert.ok(['High', 'Medium'].includes(report.diagnose.confidence.level));
  assert.ok(report.recommend.rollback.length > 0);
  assert.equal(report.approval.status, 'approved');
  assert.equal(report.approval.note, 'LGTM');
});

test('buildTriageReport classifies setup_error and negative control as false alarms', () => {
  const setup = buildTriageReport({ kind: 'setup_error', tone: 'bad', whatWentWrong: 'JDK mismatch', runId: 's1' });
  assert.match(setup.observe.verdict, /False alarm/);
  assert.equal(setup.approval.status, 'pending_review');

  const ctrl = buildTriageReport({ kind: 'negative_control', isDemoControl: true, tone: 'amber', runId: 'c1' });
  assert.match(ctrl.observe.verdict, /False alarm/);
  assert.equal(ctrl.observe.severity, 'Low');
});
