import { spawn, execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const runId = randomUUID();
const dir = resolve(root, 'runs', runId);
const workflow = resolve(root, 'cases/vernacular-vnc/repair.mjs');
const pause = ms => new Promise(done => setTimeout(done, ms));
const receiptPath = join(dir, 'repair.json');
const eventsPath = join(dir, 'events.ndjson');
const proofPath = join(dir, 'crash-proof.json');

function launch(args, env, label) {
  const child = spawn(process.execPath, [workflow, ...args], {
    cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdout = [];
  const stderr = [];
  child.stdout.on('data', chunk => stdout.push(chunk));
  child.stderr.on('data', chunk => stderr.push(chunk));
  const exited = new Promise((done, reject) => {
    child.once('error', reject);
    child.once('close', async (code, signal) => {
      try {
        await writeFile(join(dir, label + '-stdout.log'), Buffer.concat(stdout));
        await writeFile(join(dir, label + '-stderr.log'), Buffer.concat(stderr));
        done({ code, signal });
      } catch (error) { reject(error); }
    });
  });
  return { child, exited };
}

async function events() {
  try {
    return (await readFile(eventsPath, 'utf8')).split(/\r?\n/).filter(Boolean)
      .map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function main() {
  for (const name of ['SONAR_TOKEN', 'FPR_SONAR_ORG', 'FPR_SONAR_PROJECT', 'FPR_VNC_REPO', 'FPR_MAVEN_CMD']) {
    if (!process.env[name]) throw Error('Set ' + name + ' before the live crash test');
  }
  const first = launch([], { ...process.env, FPR_RUN_ID: runId }, 'first');
  const deadline = Date.now() + 12 * 60 * 1000;
  while (Date.now() < deadline) {
    if (first.child.exitCode !== null) throw Error('Workflow exited before the repair phase; see first-stderr.log');
    if ((await events()).some(entry => entry.type === 'phase_started' && entry.phase === 'repair')) break;
    await pause(250);
  }
  if (!(await events()).some(entry => entry.type === 'phase_started' && entry.phase === 'repair')) throw Error('Timed out before the repair phase');
  await pause(8000);
  if (first.child.exitCode !== null || (await events()).some(entry => entry.type === 'phase_completed' && entry.phase === 'repair')) {
    throw Error('Repair finished before interruption; no crash proof was recorded');
  }
  const killedAt = new Date().toISOString();
  await exec('taskkill', ['/PID', String(first.child.pid), '/T', '/F'], { windowsHide: true });
  const killed = await first.exited;
  const before = JSON.parse(await readFile(receiptPath, 'utf8'));
  if (before.inFlight?.name !== 'repair' || !before.steps.discover || before.steps.repair) {
    throw Error('Stopped run did not retain the expected discovery checkpoint');
  }
  const proof = {
    runId, stoppedAt: killedAt, stoppedPhase: before.inFlight.name,
    firstProcess: { pid: first.child.pid, exitCode: killed.code, signal: killed.signal },
    baseline: before.steps.discover, status: 'stopped',
  };
  await writeFile(proofPath, JSON.stringify(proof, null, 2) + '\n');

  const resumedEnv = { ...process.env };
  delete resumedEnv.FPR_RUN_ID;
  const second = launch([runId], resumedEnv, 'resumed');
  const resumed = await second.exited;
  const after = JSON.parse(await readFile(receiptPath, 'utf8'));
  const trace = await events();
  const commitCount = after.steps.repair?.candidate ?
    (await exec('git', ['-C', join(dir, 'checkout'), 'rev-list', '--count',
      after.steps.discover.sha + '..' + after.steps.repair.candidate], { windowsHide: true })).stdout.trim() : '0';
  proof.resumedAt = trace.find(entry => entry.type === 'run_resumed')?.at;
  proof.resumeExitCode = resumed.code;
  proof.reusedBaseline = trace.some(entry => entry.type === 'phase_reused' && entry.phase === 'discover');
  proof.repairCommitCount = Number(commitCount);
  proof.finalStatus = after.status;
  proof.testedSha = after.steps.replay?.testedSha;
  proof.sonarSha = after.steps.verify?.sha;
  proof.qualityGate = after.steps.verify?.gate;
  proof.status = resumed.code === 0 && after.status === 'verified' && proof.reusedBaseline &&
    proof.repairCommitCount === 1 && proof.testedSha === proof.sonarSha && proof.qualityGate === 'OK'
    ? 'verified' : 'failed';
  await writeFile(proofPath, JSON.stringify(proof, null, 2) + '\n');
  console.log(proof.status, proofPath);
  if (proof.status !== 'verified') process.exitCode = 1;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
