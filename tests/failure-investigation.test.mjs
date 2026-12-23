import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { classifyBaseline, investigateFailure } from '../src/failure-investigation.mjs';
import { withJavaMajor } from '../src/java-runtime.mjs';

const baseline = { runId: 'fixture-vnc', commit: '71bf1b2e06b1e2d2f22e2291f1601795e7078f10',
  status: 'command_failed', exitCode: 1, stdout: [
    '[ERROR] ClientEventHandlerTest.stop preserves caller interruption while stopping the worker',
    '[ERROR] Tests run: 1, Failures: 1, Errors: 0, Skipped: 0',
  ].join('\n') };

test('Java setup and unsupported assertions are reported without attempting a code repair', async () => {
  const unsupported = { ...baseline, commit: 'a'.repeat(40) };
  const setup = { ...baseline, stdout: 'Tests run: 0, Failures: 0, Errors: 0, Skipped: 0',
    stderr: 'UnsupportedClassVersionError' };
  for (const [receipt, expected] of [[unsupported, 'assertion_failed'], [setup, 'setup_error']]) {
    const report = await investigateFailure(receipt, () => assert.fail('An unsupported repair was started'));
    assert.equal(report.status, 'reported');
    assert.equal(report.diagnosis.kind, expected);
  }
  assert.equal(classifyBaseline({ status: 'passed', exitCode: 0 }).kind, 'passed');
});

test('supported regression repairs require passing test and Sonar evidence on the same candidate', async () => {
  const candidate = 'b'.repeat(40);
  const receipt = { status: 'verified', steps: { discover: { sha: baseline.commit }, repair: { candidate },
    replay: { testedSha: candidate, passed: 86 }, verify: { sha: candidate, gate: 'OK' } } };
  const response = { runId: 'repair-fixture', receipt };
  const report = await investigateFailure(baseline, async evidence => {
    assert.equal(evidence.commit, baseline.commit);
    return response;
  });
  assert.equal(report.status, 'repair_verified');
  assert.equal(report.testsPassed, 86);
  receipt.steps.verify.sha = baseline.commit;
  assert.equal((await investigateFailure(baseline, async () => response)).status, 'repair_blocked');
});

test('Java runtime selection requires the requested version and only changes the child environment', async t => {
  const home = await mkdtemp(join(tmpdir(), 'nightwatch-jdk-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  await writeFile(join(home, 'release'), 'JAVA_VERSION="21.0.9"\n');
  const env = { JAVA_HOME: 'other', FPR_JAVA_21_HOME: home, Path: 'existing' };
  const selected = await withJavaMajor(env, 21);
  assert.equal(selected.JAVA_HOME, home);
  assert.equal(selected.Path, `${join(home, 'bin')}${delimiter}existing`);
  assert.equal(env.JAVA_HOME, 'other');
  await assert.rejects(withJavaMajor({ JAVA_HOME: home }, 17), /JDK 17/);
});

test('classifyBaseline distinguishes setup error from real test failure', () => {
  const setupError = { status: 'command_failed', errorCode: 'JAVA_SETUP', stderr: 'Java preflight failed' };
  const versionError = { status: 'command_failed', stdout: 'UnsupportedClassVersionError: class file version 65.0' };
  const testFailure = { status: 'command_failed', stdout: '[ERROR] Tests run: 1, Failures: 1, Errors: 0, Skipped: 0\n[ERROR] ClientEventHandlerTest.stop preserves caller interruption while stopping the worker' };

  assert.equal(classifyBaseline(setupError).kind, 'setup_error');
  assert.equal(classifyBaseline(versionError).kind, 'setup_error');
  assert.equal(classifyBaseline(testFailure).kind, 'assertion_failed');
});
