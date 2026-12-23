import { execFile } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const runId = process.argv[2];
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(runId || '')) {
  throw Error('Usage: node scripts/verify-crash-proof.mjs <run-id>');
}
const runs = resolve('runs');
const run = (await readdir(runs, { withFileTypes: true })).find(entry => entry.isDirectory() && entry.name === runId);
if (!run) throw Error('Run directory not found');
const dir = join(runs, run.name);
const proofPath = join(dir, 'crash-proof.json');
const proof = JSON.parse(await readFile(proofPath, 'utf8'));
if (proof.resumeExitCode !== undefined) {
  proof.firstResumeExitCode = proof.resumeExitCode;
  delete proof.resumeExitCode;
}
const receipt = JSON.parse(await readFile(join(dir, 'repair.json'), 'utf8'));
const events = (await readFile(join(dir, 'events.ndjson'), 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line));
const commitCount = receipt.steps.repair?.candidate ? Number((await exec('git', [
  '-C', join(dir, 'checkout'), 'rev-list', '--count',
  receipt.steps.discover.sha + '..' + receipt.steps.repair.candidate, '--',
], { windowsHide: true })).stdout.trim()) : 0;
const stopped = events.findIndex(event => event.type === 'phase_started' && event.phase === proof.stoppedPhase);
const resumed = events.findIndex((event, index) => index > stopped && event.type === 'run_resumed');
const reused = events.findIndex((event, index) => index > resumed && event.type === 'phase_reused' && event.phase === 'discover');
proof.resumedAt = events[resumed]?.at;
proof.resumeCount = events.filter(event => event.type === 'run_resumed').length;
proof.reusedBaseline = reused > resumed;
proof.repairCommitCount = commitCount;
proof.finalStatus = receipt.status;
proof.testedSha = receipt.steps.replay?.testedSha;
proof.sonarSha = receipt.steps.verify?.sha;
proof.qualityGate = receipt.steps.verify?.gate;
proof.status = proof.runId === runId && proof.stoppedPhase === 'repair' &&
  proof.baseline?.sha === receipt.steps.discover?.sha &&
  stopped >= 0 && resumed > stopped && proof.reusedBaseline &&
  receipt.status === 'verified' && commitCount === 1 &&
  proof.testedSha === receipt.steps.repair?.candidate &&
  proof.testedSha === proof.sonarSha && proof.qualityGate === 'OK'
    ? 'verified' : 'failed';
await writeFile(proofPath, JSON.stringify(proof, null, 2) + '\n');
console.log(proof.status, proofPath);
if (proof.status !== 'verified') process.exitCode = 1;
