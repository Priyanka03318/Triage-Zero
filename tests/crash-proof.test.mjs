import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const verifier = fileURLToPath(new URL('../scripts/verify-crash-proof.mjs', import.meta.url));

test('crash proof requires saved repair evidence before it can verify recovery', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'fpr-proof-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const runId = '12345678-1234-1234-1234-123456789abc';
  const dir = join(cwd, 'runs', runId);
  await mkdir(dir, { recursive: true });
  const baseline = { sha: 'a'.repeat(40) };
  const proofPath = join(dir, 'crash-proof.json');
  await writeFile(proofPath, JSON.stringify({ runId, baseline, stoppedPhase: 'repair' }));
  await writeFile(join(dir, 'repair.json'), JSON.stringify({ status: 'blocked', steps: { discover: baseline } }));
  const events = [{ type: 'phase_started', phase: 'repair' }, { type: 'run_resumed' }, { type: 'phase_reused', phase: 'discover' }];
  await writeFile(join(dir, 'events.ndjson'), events.map(event => JSON.stringify(event)).join('\n') + '\n');
  await assert.rejects(exec(process.execPath, [verifier, runId], { cwd }), error => error.code === 1);
  const proof = JSON.parse(await readFile(proofPath, 'utf8'));
  assert.equal(proof.reusedBaseline, true);
  assert.equal(proof.status, 'failed');
  assert.equal(proof.repairCommitCount, 0);

  const checkout = join(dir, 'checkout');
  await mkdir(checkout);
  const git = async (...args) => (await exec('git', args, { cwd: checkout })).stdout.trim();
  await git('init', '--quiet');
  const commit = message => git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgSign=false', 'commit', '--allow-empty', '--quiet', '-m', message);
  await commit('baseline');
  baseline.sha = await git('rev-parse', 'HEAD');
  await commit('candidate');
  const candidate = await git('rev-parse', 'HEAD');
  await writeFile(proofPath, JSON.stringify({ runId, baseline, stoppedPhase: 'repair', resumeExitCode: 0 }));
  const receipt = { status: 'verified', steps: { discover: baseline, repair: { candidate },
    replay: { testedSha: candidate }, verify: { sha: baseline.sha, gate: 'OK' } } };
  const receiptPath = join(dir, 'repair.json');
  await writeFile(receiptPath, JSON.stringify(receipt));
  await assert.rejects(exec(process.execPath, [verifier, runId], { cwd }), error => error.code === 1);
  receipt.steps.verify.sha = candidate;
  await writeFile(receiptPath, JSON.stringify(receipt));
  await exec(process.execPath, [verifier, runId], { cwd });
  assert.equal(JSON.parse(await readFile(proofPath, 'utf8')).status, 'verified');
});
