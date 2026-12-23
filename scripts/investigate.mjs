import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { investigateFailure } from '../src/failure-investigation.mjs';
import { withJavaMajor } from '../src/java-runtime.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const exec = promisify(execFile);
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));

async function repairVnc(baseline, resumeId) {
  const runId = resumeId ?? randomUUID();
  const receiptPath = join(root, 'runs', runId, 'repair.json');
  if (resumeId) {
    const saved = await readJson(receiptPath);
    if (saved.runId !== resumeId || saved.status !== 'blocked' || saved.steps?.discover?.sha !== baseline.commit) {
      throw Error('The saved repair is not blocked at the pinned baseline');
    }
  }
  let succeeded = false;
  try {
    const env = await withJavaMajor({ ...process.env,
      FPR_VNC_BASE_SHA: baseline.commit, FPR_VNC_REPO: baseline.repoPath }, 17);
    delete env.FPR_RUN_ID;
    if (!resumeId) env.FPR_RUN_ID = runId;
    await exec(process.execPath, ['cases/vernacular-vnc/repair.mjs', ...(resumeId ? [resumeId] : [])], {
      cwd: root, env, timeout: 30 * 60 * 1000, maxBuffer: 1024 * 1024, windowsHide: true,
    });
    succeeded = true;
  } catch {
    // Use the worker receipt for details. Process errors may contain environment-specific output.
  }
  const receipt = await readJson(receiptPath).catch(() => null);
  return { runId, receipt: succeeded && receipt?.runId === runId ? receipt : null };
}

export async function investigateSavedRun(runId, allowRepair = false, resumeId) {
  if (typeof runId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(runId)) throw Error('Invalid baseline run ID');
  if (resumeId !== undefined && (!allowRepair || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(resumeId))) {
    throw Error('Invalid repair checkpoint ID');
  }
  const baseline = await readJson(join(root, 'runs', runId, 'baseline.json'));
  if (baseline.runId !== runId || typeof baseline.repoPath !== 'string' || !/^[a-f0-9]{40}$/.test(baseline.commit)) {
    throw Error('Baseline receipt is missing pinned checkout evidence');
  }
  const dir = join(root, 'runs', `investigation-${runId}-${randomUUID().slice(0, 8)}`);
  await mkdir(dir);
  const startedAt = new Date().toISOString();
  const outcome = await investigateFailure(baseline, allowRepair ? evidence => repairVnc(evidence, resumeId) : undefined);
  const reportPath = join(dir, 'report.json');
  const temp = join(dir, 'report.tmp');
  await writeFile(temp, JSON.stringify({ ...outcome, startedAt, finishedAt: new Date().toISOString() }, null, 2) + '\n');
  await rename(temp, reportPath);
  return { ...outcome, reportPath };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [runId, mode, resumeId, extra] = process.argv.slice(2);
  try {
    if (!runId || extra || (mode && mode !== '--repair')) throw Error('Usage: npm run investigate -- <baseline-run-id> [--repair [repair-run-id]]');
    const result = await investigateSavedRun(runId, mode === '--repair', resumeId);
    console.log(result.status, result.reportPath);
    if (result.status === 'repair_blocked') process.exitCode = 2;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
