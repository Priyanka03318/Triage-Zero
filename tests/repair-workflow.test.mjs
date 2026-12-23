import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runRepairWorkflow } from '../src/repair-workflow.mjs';

const baseline = 'a'.repeat(40);
const candidate = 'b'.repeat(40);

async function runCase(t, { failReplay, sonarSha = candidate, gate = 'OK', resume = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'fpr-workflow-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [];
  const runId = 'fixture';
  const receipt = {
    runId, status: 'running', error: '',
    steps: resume ? { discover: { sha: baseline } } : {},
  };
  await runRepairWorkflow({
    id: 'fixture', name: 'Fixture repair', runId, dir, receipt, resume,
    phases: {
      // The runner owns the order, regardless of how the adapter declares its phases.
      verify() { calls.push('verify'); return { sha: sonarSha, gate }; },
      discover() { calls.push('discover'); return { sha: baseline }; },
      repair() { calls.push('repair'); return { candidate }; },
      replay() {
        calls.push('replay');
        if (failReplay) throw Error('Regression assertion failed');
        return { testedSha: candidate };
      },
    },
    validateReuse(phase, saved) {
      assert.equal(phase, 'discover');
      assert.equal(saved.steps.discover.sha, baseline);
      calls.push('reuse discover');
    },
  });
  const saved = JSON.parse(await readFile(join(dir, 'repair.json'), 'utf8'));
  const trace = (await readFile(join(dir, 'events.ndjson'), 'utf8')).trim().split('\n')
    .map(line => JSON.parse(line));
  assert.ok(saved.omegaRunId);
  assert.equal(trace.at(-1).status, saved.status);
  return { saved, calls, trace };
}

test('Omega continues a separate case from its validated discovery checkpoint', async t => {
  const { saved, calls, trace } = await runCase(t, { resume: true });
  assert.deepEqual(calls, ['reuse discover', 'repair', 'replay', 'verify']);
  assert.ok(trace.some(event => event.type === 'phase_reused' && event.phase === 'discover'));
  assert.equal(saved.status, 'verified');
  assert.equal(saved.steps.verify.sha, candidate);
});

test('a failing replay blocks Sonar verification and leaves a rejection record', async t => {
  const { saved, calls, trace } = await runCase(t, { failReplay: true });
  assert.deepEqual(calls, ['discover', 'repair', 'replay']);
  assert.equal(saved.status, 'blocked');
  assert.match(saved.error, /Regression assertion failed/);
  assert.ok(trace.some(event => event.type === 'phase_failed' && event.phase === 'replay'));
});

test('a green gate on an older commit and a failing gate on the tested commit both block the repair', async t => {
  const stale = await runCase(t, { sonarSha: baseline });
  assert.equal(stale.saved.status, 'blocked');
  assert.match(stale.saved.error, /did not analyze the tested commit/);
  const failed = await runCase(t, { gate: 'ERROR' });
  assert.equal(failed.saved.status, 'blocked');
  assert.match(failed.saved.error, /Quality gate did not pass/);
  assert.equal(failed.saved.steps.verify, undefined);
});
