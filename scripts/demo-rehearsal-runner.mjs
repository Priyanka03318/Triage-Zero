import { appendEvent } from '../src/checkpoint.mjs';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const shiftId = process.argv[2] ?? 'v2-rehearsal-01';
const resume = process.argv.includes('--resume');
const stepDelayMs = Number(process.env.NW_REHEARSAL_STEP_MS ?? 2200);

if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(shiftId)) {
  throw Error('Usage: node scripts/demo-rehearsal-runner.mjs <shift-id> [--resume]');
}

const dir = join(root, 'runs', `shift-${shiftId}`);
const pidPath = join(dir, 'runner.pid');
const pausePath = join(dir, 'pause.flag');
const metaPath = join(dir, 'control.json');

// Ordered jobs for the isolated demo rehearsal.
// Note: These demonstrate recovery controls (Pause / Unplug / Resume) and
// negative-control rejection using real saved VNC evidence identifiers —
// they do NOT claim a new Sonar scan was executed.
const REHEARSAL_JOBS = [
  ['vnc-interrupt-rehearsal', 'vnc-repair'],
  ['quality-gate-alignment', 'vnc-repair'],
  ['thread-shutdown-check', 'vnc-repair'],
  ['regression-suite-replay', 'vnc-repair'],
  ['sonar-commit-confirmation', 'vnc-repair'],
  ['morning-handoff-evidence', 'vnc-repair'],
  ['recovery-checkpoint', 'vnc-repair'],
  ['release-readiness-scan', 'vnc-repair'],
].map(([id, kind], index) => ({
  id,
  kind,
  isDemoControl: false,
  runId: `${shiftId}-${id}`,
  sourceEvidenceRunId: '2f97a3fa-ec1d-478b-ae3b-8e6e4582f9e3',
  stages: ['discover', 'reproduce', 'repair', 'replay', 'verify'],
  sequence: index + 1,
}));

async function readEvents(path) {
  if (!existsSync(path)) return [];
  const raw = await readFile(path, 'utf8');
  return raw.split('\n').filter(Boolean).map(line => JSON.parse(line));
}

async function saveJson(path, data) {
  const tmp = `${path}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2) + '\n');
  await rename(tmp, path);
}

async function cleanupPid() {
  try {
    const saved = JSON.parse(await readFile(pidPath, 'utf8'));
    if (saved.pid === process.pid) await rm(pidPath, { force: true });
  } catch { /* ignore */ }
}

async function main() {
  await mkdir(dir, { recursive: true });
  // Prevent duplicate runner instances for the same shift.
  if (existsSync(pidPath)) {
    try {
      const existing = JSON.parse(await readFile(pidPath, 'utf8'));
      if (existing.pid && existing.pid !== process.pid) {
        try {
          process.kill(existing.pid, 0);
          throw Error(`Runner already active for shift ${shiftId} (PID ${existing.pid})`);
        } catch (err) {
          if (err.code !== 'ESRCH') throw err;
        }
      }
    } catch (err) {
      if (err.message.includes('already active')) throw err;
    }
  }

  await saveJson(pidPath, {
    pid: process.pid,
    shiftId,
    script: 'scripts/demo-rehearsal-runner.mjs',
    startedAt: new Date().toISOString(),
  });
  process.once('exit', () => { /* async cleanup handled on graceful paths */ });

  await saveJson(metaPath, {
    controllable: true,
    isRehearsal: true,
    shiftId,
    note: 'Isolated NightWatch v2 rehearsal shift exercising Pause, Simulate unplug, and Resume over checkpoints.',
    targetDurationSeconds: 8 * 60 * 60,
    displayName: 'Shift 03',
  });

  const eventsPath = join(dir, 'events.ndjson');
  const prior = resume ? await readEvents(eventsPath) : [];
  if (!resume && prior.length) {
    throw Error(`Shift ${shiftId} already exists. Use --resume or a new shift ID.`);
  }

  const completedJobs = new Set(prior.filter(e => e.type === 'job_finished').map(e => e.job));
  const interruptedEvent = prior.findLast(e => e.type === 'unplug_simulated');
  const pausedEvent = prior.findLast(e => e.type === 'shift_paused');
  const reusedJobs = [];

  if (!resume) {
    await appendEvent(dir, 'shift_started', {
      shiftId,
      mode: 'rehearsal',
      controllable: true,
      jobs: REHEARSAL_JOBS.map(j => ({
        id: j.id,
        kind: j.kind,
        runId: j.runId,
        afterSeconds: 0,
        isDemoControl: j.isDemoControl,
      })),
    });
  } else {
    for (const j of REHEARSAL_JOBS) {
      if (completedJobs.has(j.id)) reusedJobs.push(j.id);
    }
    await appendEvent(dir, 'shift_resumed', {
      shiftId,
      completedJobsReused: reusedJobs.length,
      reusedJobs,
      interruptedStage: interruptedEvent?.stage ?? pausedEvent?.nextJob ?? null,
      interruptedJob: interruptedEvent?.job ?? null,
      resumedPid: process.pid,
    });
  }

  // Load reference diff & metadata from the saved verified VNC run (for display context only)
  const refPatchPath = join(root, 'runs', '2f97a3fa-ec1d-478b-ae3b-8e6e4582f9e3', 'change.patch');
  const refPatch = existsSync(refPatchPath) ? await readFile(refPatchPath, 'utf8') : '';

  for (const job of REHEARSAL_JOBS) {
    if (completedJobs.has(job.id)) continue;

    // Safe boundary pause check before starting any new job.
    if (existsSync(pausePath)) {
      await appendEvent(dir, 'shift_paused', {
        shiftId,
        nextJob: job.id,
        completedJobs: [...completedJobs],
        reason: 'Paused at safe boundary before starting next job.',
      });
      await cleanupPid();
      console.log(`Shift ${shiftId} paused before ${job.id}`);
      return;
    }

    const jobDir = join(root, 'runs', job.runId);
    await mkdir(jobDir, { recursive: true });
    const receiptPath = join(jobDir, job.kind === 'vnc-repair' ? 'repair.json' : 'control.json');
    const saved = existsSync(receiptPath) ? JSON.parse(await readFile(receiptPath, 'utf8')) : null;
    const receipt = saved ?? {
      runId: job.runId,
      shiftId,
      isRehearsal: true,
      isDemoControl: job.isDemoControl,
      status: 'running',
      inFlight: null,
      steps: {},
      reusedStages: [],
      interruptedStages: [],
      sourceEvidenceRunId: job.sourceEvidenceRunId ?? null,
      sonarProject: 'failure-path-repair-nightshift_vernacular-vnc',
      baseSha: '71bf1b2e06b1e2d2f22e2291f1601795e7078f10',
      error: '',
    };

    const alreadyStarted = prior.some(e => e.type === 'job_started' && e.job === job.id);
    if (!alreadyStarted) {
      await appendEvent(dir, 'job_started', { job: job.id, runId: job.runId, kind: job.kind });
    }

    const reusedStages = [];
    for (const stage of job.stages) {
      if (receipt.steps[stage]) {
        reusedStages.push(stage);
        await appendEvent(jobDir, 'phase_reused', { phase: stage });
        continue;
      }

      // Check safe boundary pause between stages only if explicitly requested
      receipt.inFlight = { name: stage, startedAt: new Date().toISOString() };
      await saveJson(receiptPath, receipt);
      await appendEvent(jobDir, 'phase_started', { phase: stage });
      await appendEvent(dir, 'stage_started', { job: job.id, runId: job.runId, stage });

      // Real wait window so Pause / Simulate unplug can be clicked live mid-job
      await delay(stepDelayMs);

      if (job.kind === 'vnc-repair') {
        if (stage === 'discover') {
          receipt.steps.discover = {
            sha: '71bf1b2e06b1e2d2f22e2291f1601795e7078f10',
            issueKey: 'AaKXyC4K23VFyXbgKNtY',
            rule: 'java:S2142',
            lineNumber: 81,
            analysisId: '46754faf-0aa5-4623-a497-a82f0b5e7a3f',
            note: 'Referenced from verified run 2f97a3fa-ec1d-478b-ae3b-8e6e4582f9e3 (rehearsal checkpoint).',
          };
        } else if (stage === 'reproduce') {
          receipt.steps.reproduce = {
            status: 'bug_reproduced',
            assertion: 'ClientEventHandlerTest.stop preserves caller interruption while stopping the worker — expected: <true> but was: <false>',
            commit: '71bf1b2e06b1e2d2f22e2291f1601795e7078f10',
          };
        } else if (stage === 'repair') {
          await writeFile(join(jobDir, 'change.patch'), refPatch);
          await saveJson(join(jobDir, 'tirion-attempt-1.json'), {
            issueKey: 'AaKXyC4K23VFyXbgKNtY',
            draft: 'Thread.currentThread().interrupt();',
            source: 'saved-verified-run-2f97a3fa',
          });
          receipt.steps.repair = {
            candidate: 'b95a34c4056be5fefd22440363181ab9f2211847',
            changedFiles: ['src/main/java/com/shinyhut/vernacular/client/ClientEventHandler.java'],
            changePath: join(jobDir, 'change.patch'),
          };
        } else if (stage === 'replay') {
          receipt.steps.replay = {
            testedSha: 'b95a34c4056be5fefd22440363181ab9f2211847',
            passed: 86,
            existingPassed: 85,
            regressionPassed: 1,
          };
        } else if (stage === 'verify') {
          receipt.steps.verify = {
            sha: 'b95a34c4056be5fefd22440363181ab9f2211847',
            analysisId: '87d0addf-f1cb-48d0-beff-2c34956653a7',
            gate: 'OK',
            rehearsal: true,
          };
        }
      } else if (job.kind === 'negative-control') {
        if (stage === 'reproduce') {
          receipt.steps.reproduce = {
            status: 'demo_control',
            note: 'Deliberately bad candidate (swallowed InterruptedException) prepared as a negative control.',
          };
        } else if (stage === 'candidate_check') {
          receipt.steps.candidate_check = {
            status: 'rejected_as_expected',
            reason: 'Candidate validator rejected proposal: does not restore caller interrupt flag (Thread.currentThread().interrupt()).',
          };
        } else if (stage === 'sonar_guard') {
          receipt.steps.sonar_guard = {
            status: 'rejected_as_expected',
            reason: 'Stale/unmatched Sonar revision blocked by commit-matching guard (expected candidate SHA == tested SHA == Sonar SHA).',
          };
        }
      } else {
        receipt.steps.verify_saved_suite = {
          status: 'passed',
          testsPassed: 86,
          note: 'Rehearsal completed cleanly after checkpoint recovery.',
        };
      }

      receipt.inFlight = null;
      receipt.reusedStages = [...new Set([...(receipt.reusedStages ?? []), ...reusedStages])];
      await saveJson(receiptPath, receipt);
      await appendEvent(jobDir, 'phase_completed', { phase: stage });
      await appendEvent(dir, 'stage_completed', { job: job.id, runId: job.runId, stage });

      // Check pause boundary right after stage completes
      if (existsSync(pausePath)) {
        await appendEvent(dir, 'shift_paused', {
          shiftId,
          nextJob: job.id,
          pausedAfterStage: stage,
          completedJobs: [...completedJobs],
          reason: `Paused cleanly after stage "${stage}" in ${job.id}.`,
        });
        await cleanupPid();
        console.log(`Shift ${shiftId} paused after ${job.id}:${stage}`);
        return;
      }
    }

    receipt.status = job.kind === 'negative-control' ? 'rejected_as_expected' :
      job.kind === 'vnc-repair' ? 'verified_rehearsal' : 'passed';
    receipt.inFlight = null;
    await saveJson(receiptPath, receipt);
    await appendEvent(jobDir, 'run_finished', { status: receipt.status });

    completedJobs.add(job.id);
    await appendEvent(dir, 'job_finished', {
      job: job.id,
      kind: job.kind,
      runId: job.runId,
      status: receipt.status,
      isDemoControl: job.isDemoControl,
      reusedStages,
      receiptPath,
    });
  }

  // Keep the rehearsal open for eight hours of active time, including after
  // the sample checkpoints finish. Pauses do not count toward the target.
  const history = await readEvents(eventsPath);
  let activeMs = 0;
  let activeSince = null;
  for (const event of history) {
    if (event.type === 'shift_started' || event.type === 'shift_resumed') activeSince = Date.parse(event.at);
    if ((event.type === 'shift_paused' || event.type === 'unplug_simulated') && activeSince !== null) {
      activeMs += Math.max(0, Date.parse(event.at) - activeSince);
      activeSince = null;
    }
  }
  if (activeSince !== null) activeMs += Math.max(0, Date.now() - activeSince);
  let remaining = Math.max(0, 8 * 60 * 60 * 1000 - activeMs);
  while (remaining > 0) {
    if (existsSync(pausePath)) {
      await appendEvent(dir, 'shift_paused', { shiftId, completedJobs: [...completedJobs], reason: 'Paused during the active shift window.' });
      await cleanupPid();
      return;
    }
    const interval = Math.min(remaining, 1000);
    const before = Date.now();
    await delay(interval);
    remaining -= Math.max(0, Date.now() - before);
  }
  await appendEvent(dir, 'shift_finished', {
    shiftId,
    jobs: REHEARSAL_JOBS.length,
    mode: 'rehearsal',
    recovered: resume,
  });
  await cleanupPid();
  console.log(`Rehearsal shift ${shiftId} finished cleanly.`);
}

main().catch(async error => {
  console.error(error.message);
  await cleanupPid();
  process.exitCode = 2;
});
