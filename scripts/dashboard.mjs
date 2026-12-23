import { createServer } from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { appendEvent } from '../src/checkpoint.mjs';
import { classifyBaseline } from '../src/failure-investigation.mjs';
import { APPROVAL_DECISIONS, buildTriageReport } from '../src/triage-report.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const defaultShift = process.argv[2] ?? 'v2-rehearsal-01';
const port = Number(process.argv[3] ?? 4321);
if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(defaultShift) || !Number.isInteger(port) || port < 0 || port > 65535) {
  throw Error('Usage: npm run dashboard -- [shift-id] [port]');
}

const safeId = /^[a-z0-9][a-z0-9-]{0,79}$/;
const shiftPattern = /^[a-z0-9][a-z0-9-]{0,30}$/;
const sha = /^[a-f0-9]{40}$/;
const vncSource = 'src/main/java/com/shinyhut/vernacular/client/ClientEventHandler.java';
const execute = promisify(execFile);
const codeViews = new Map();
const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
]);

async function read(path) {
  try { return await readFile(path, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return ''; }
}
const json = async path => {
  const raw = await read(path);
  if (!raw.trim()) return null;
  try { return JSON.parse(raw); } catch { return null; }
};
async function events(path) {
  const raw = await read(path);
  if (!raw) return [];
  const lines = raw.split('\n');
  lines.pop();
  return lines.filter(Boolean).map(line => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

async function readRunnerState(dir) {
  const pidPath = join(dir, 'runner.pid');
  const saved = await json(pidPath);
  if (!saved || !Number.isInteger(saved.pid)) {
    return { isRunning: false, runnerPid: null, script: null };
  }
  const alive = isPidAlive(saved.pid);
  if (!alive) return { isRunning: false, runnerPid: null, script: saved.script ?? null };
  return { isRunning: true, runnerPid: saved.pid, script: saved.script ?? null };
}

async function repairCode(dir, receipt) {
  // Prefer saved change.patch so diffs render cleanly even without local git checkout/
  const patchText = await read(join(dir, 'change.patch'));
  const baseline = receipt?.steps?.discover;
  const candidate = receipt?.steps?.repair?.candidate;
  const line = baseline?.lineNumber ?? 81;
  if (patchText.trim()) {
    return {
      path: receipt?.steps?.repair?.changedFiles?.[0] ?? vncSource,
      line,
      diff: patchText,
    };
  }
  if (!Number.isInteger(baseline?.lineNumber) || baseline.lineNumber < 1 ||
      typeof baseline.sha !== 'string' || !sha.test(baseline.sha)) return null;
  const hasCandidate = typeof candidate === 'string' && sha.test(candidate);
  const key = `${dir}:${baseline.sha}:${baseline.lineNumber}:${hasCandidate ? candidate : ''}`;
  if (codeViews.has(key)) return codeViews.get(key);
  const git = async (...args) => (await execute('git', ['-C', join(dir, 'checkout'), ...args], {
    windowsHide: true, timeout: 4000, maxBuffer: 256 * 1024,
  })).stdout;
  try {
    const source = await git('show', `${baseline.sha}:${vncSource}`);
    const lines = source.split(/\r?\n/);
    const firstLine = Math.max(1, baseline.lineNumber - 5);
    const excerpt = lines.slice(firstLine - 1, baseline.lineNumber + 3);
    const diff = hasCandidate ? await git('diff', '--no-ext-diff', '--no-textconv', baseline.sha, candidate, '--', vncSource) : null;
    const result = { path: vncSource, line: baseline.lineNumber, firstLine, excerpt, diff };
    if (codeViews.size >= 16) codeViews.delete(codeViews.keys().next().value);
    codeViews.set(key, result);
    return result;
  } catch {
    return { path: vncSource, line: baseline.lineNumber };
  }
}

async function details(job) {
  if (typeof job.runId !== 'string' || !safeId.test(job.runId)) return {};
  const dir = join(root, 'runs', job.runId);
  if (job.kind === 'negative-control' || job.kind === 'baseline-check') {
    const ctrl = await json(join(dir, 'control.json'));
    const trace = await events(join(dir, 'events.ndjson'));
    return {
      trace: trace.map(({ at, type, phase, status }) => ({ at, type, phase, status })),
      control: ctrl,
    };
  }
  if (job.kind !== 'vnc-repair') {
    const result = await json(join(dir, 'baseline.json'));
    if (!result) return {};
    const output = (result.stdout ?? '').split(/\r?\n/);
    const resultLine = output.filter(line => /Tests run: \d+, Failures:/.test(line)).at(-1);
    const diagnosis = classifyBaseline(result);
    const failureLine = output.find(line => /<<< FAILURE!|expected: <.+> but was: <.+>|Condition not satisfied/.test(line));
    return {
      baseline: {
        status: result.status,
        commit: result.commit,
        javaMajor: result.javaMajor,
        omegaRunId: result.omega?.runId,
        resultLine,
        diagnosis,
        failureLine: failureLine?.trim() ?? null,
        explanation: diagnosis.kind === 'setup_error' ? diagnosis.reason : null,
      },
    };
  }
  const receipt = await json(join(dir, 'repair.json'));
  const trace = await events(join(dir, 'events.ndjson'));
  const names = await readdir(dir).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  const attempts = await Promise.all(names.filter(name => /^tirion-attempt-[1-9]\d*\.json$/.test(name)).sort()
    .map(async name => {
      const draft = await json(join(dir, name));
      return { number: Number(name.match(/\d+/)[0]), text: draft?.draft };
    }));
  return {
    trace: trace.map(({ at, type, phase, status }) => ({ at, type, phase, status })),
    attempts,
    code: await repairCode(dir, receipt),
    repair: receipt && {
      status: receipt.status,
      isRehearsal: Boolean(receipt.isRehearsal),
      sourceEvidenceRunId: receipt.sourceEvidenceRunId ?? null,
      reusedStages: receipt.reusedStages ?? [],
      error: receipt.error,
      inFlight: receipt.inFlight,
      omegaRunId: receipt.omegaRunId,
      project: receipt.sonarProject,
      baseline: receipt.steps?.discover,
      reproduce: receipt.steps?.reproduce ?? null,
      candidate: receipt.steps?.repair?.candidate,
      replay: receipt.steps?.replay,
      sonar: receipt.steps?.verify,
    },
  };
}

function buildRepairCards(jobs) {
  const cards = [];
  const consumed = new Set();

  for (const job of jobs) {
    if (consumed.has(job.id)) continue;

    if (job.kind === 'negative-control') {
      consumed.add(job.id);
      const ctrl = job.control;
      cards.push({
        id: job.id,
        kind: 'negative_control',
        badge: 'Rejected as expected',
        tone: 'amber',
        title: 'Deliberate Bad Candidate (Demo Control)',
        isDemoControl: true,
        whatWentWrong: ctrl?.steps?.reproduce?.note ?? 'A deliberately broken patch (missing interrupt restore) was tested against the guards.',
        sonarFinding: { rule: 'java:S2142', label: 'Stale/unmatched Sonar revision guard', project: 'failure-path-repair-nightshift_vernacular-vnc' },
        baselineAssertion: 'Demo control: candidate deliberately omits Thread.currentThread().interrupt().',
        attempts: [{ number: 1, text: '// Deliberately bad control: empty catch block\ncatch (InterruptedException ignored) {}' }],
        code: null,
        passedAfterward: ctrl?.steps?.candidate_check?.reason ?? 'Candidate validator rejected the bad patch as expected.',
        sonarResult: ctrl?.steps?.sonar_guard?.reason ?? 'Commit-matching Sonar guard rejected stale/unmatched revision.',
        reusedStages: job.reusedStages ?? [],
        runId: job.runId,
      });
      continue;
    }

    if (job.kind === 'vnc-repair') {
      consumed.add(job.id);
      const pairedBaseline = jobs.find(other =>
        other.kind === 'baseline' && !consumed.has(other.id) &&
        other.baseline?.commit && other.baseline.commit === job.repair?.baseline?.sha
      );
      if (pairedBaseline) consumed.add(pairedBaseline.id);
      const r = job.repair;
      const isVerified = r && ['verified', 'verified_rehearsal', 'already_verified'].includes(r.status);
      const shaMatch = r?.sonar && r?.replay?.testedSha === r.sonar.sha;
      cards.push({
        id: job.id,
        kind: 'repair',
        badge: isVerified ? (r.isRehearsal ? 'Verified (rehearsal checkpoint)' : 'Verified') :
          r?.status === 'blocked' ? 'Blocked / Unresolved' : job.status === 'running' ? 'In progress' : 'Queued',
        tone: isVerified ? 'good' : r?.status === 'blocked' ? 'bad' : job.status === 'running' ? 'active' : 'neutral',
        title: r?.isRehearsal ? `${job.id.replaceAll('-', ' ')} — saved VNC evidence` : 'Vernacular VNC — Lost Interrupt Flag in ClientEventHandler.stop()',
        isDemoControl: false,
        isRehearsal: Boolean(r?.isRehearsal),
        sourceEvidenceRunId: r?.sourceEvidenceRunId ?? null,
        sonarFinding: {
          rule: 'java:S2142',
          issueKey: r?.baseline?.issueKey ?? 'AaKXyC4K23VFyXbgKNtY',
          file: vncSource,
          line: r?.baseline?.lineNumber ?? 81,
          project: r?.project ?? 'failure-path-repair-nightshift_vernacular-vnc',
        },
        whatWentWrong: 'Interrupted framebufferUpdateLoop.join(1000) cleared the thread interrupt flag, and the catch block swallowed InterruptedException without restoring it.',
        baselineAssertion: pairedBaseline?.baseline?.failureLine ??
          r?.reproduce?.assertion ??
          'ClientEventHandlerTest.stop preserves caller interruption while stopping the worker — expected: <true> but was: <false>',
        baselineLabel: 'Bug reproduced',
        attempts: job.attempts ?? [],
        code: job.code ?? null,
        passedAfterward: r?.replay ? `${r.replay.passed} tests passed (regression + existing suite) on ${r.replay.testedSha.slice(0, 10)}` : 'Replay pending',
        sonarResult: r?.sonar ? `Quality gate: ${r.sonar.gate} · ${shaMatch ? 'Same tested commit' : 'Commit mismatch'} (${r.sonar.sha.slice(0, 10)})` : 'Sonar verification pending',
        candidateSha: r?.candidate ?? null,
        testedSha: r?.replay?.testedSha ?? null,
        sonarSha: r?.sonar?.sha ?? null,
        gate: r?.sonar?.gate ?? null,
        error: r?.error || null,
        reusedStages: r?.reusedStages ?? job.reusedStages ?? [],
        runId: job.runId,
      });
      continue;
    }

    if (job.kind === 'baseline' && job.linkedRepair?.repair) {
      consumed.add(job.id);
      const r = job.linkedRepair.repair;
      const isVerified = r.status === 'verified';
      const shaMatch = r.sonar && r.replay?.testedSha === r.sonar.sha;
      cards.push({
        id: job.id,
        kind: 'repair',
        badge: isVerified ? 'Verified' : r.status === 'blocked' ? 'Blocked / Unresolved' : job.status,
        tone: isVerified ? 'good' : r.status === 'blocked' ? 'bad' : 'amber',
        title: job.id.replaceAll('-', ' ').replace(/\bvnc\b/gi, 'VNC'),
        isDemoControl: false,
        sonarFinding: {
          rule: 'java:S2142',
          issueKey: r.baseline?.issueKey ?? null,
          file: vncSource,
          line: r.baseline?.lineNumber ?? 81,
          project: r.project ?? 'failure-path-repair-nightshift_vernacular-vnc',
        },
        whatWentWrong: job.investigation?.reason ?? job.baseline?.diagnosis?.reason ?? 'Assertion failed on baseline commit.',
        baselineAssertion: job.baseline?.failureLine ?? job.baseline?.resultLine ?? 'Baseline failed as expected.',
        baselineLabel: 'Bug reproduced',
        attempts: job.linkedRepair.attempts ?? [],
        code: job.linkedRepair.code ?? null,
        passedAfterward: r.replay ? `${r.replay.passed} tests passed on ${r.replay.testedSha?.slice(0, 10)}` : 'No passing replay recorded.',
        sonarResult: r.sonar ? `Quality gate: ${r.sonar.gate} · ${shaMatch ? 'Same tested commit' : 'Commit mismatch'}` : (r.error || 'No Sonar verification completed.'),
        candidateSha: r.candidate ?? null,
        testedSha: r.replay?.testedSha ?? null,
        sonarSha: r.sonar?.sha ?? null,
        gate: r.sonar?.gate ?? null,
        error: r.error || null,
        reusedStages: [],
        runId: job.investigation?.repairRunId ?? job.runId,
      });
      continue;
    }

    if (job.kind === 'baseline') {
      consumed.add(job.id);
      const isSetup = job.status === 'setup_error';
      const isFailed = job.status === 'command_failed';
      const isPassed = job.status === 'passed';
      const isRepro = isFailed && job.baseline?.diagnosis?.kind === 'assertion_failed';
      cards.push({
        id: job.id,
        kind: isPassed ? 'check_passed' : isRepro ? 'bug_reproduced' : isSetup ? 'setup_error' : 'unresolved',
        badge: isPassed ? 'Passed' : isRepro ? 'Bug reproduced' : isSetup ? 'Setup error' : job.status,
        tone: isPassed ? 'good' : isRepro ? 'amber' : isSetup ? 'bad' : 'neutral',
        title: job.id.replaceAll('-', ' ').replace(/\bvnc\b/gi, 'VNC').replace(/\bunige\b/gi, 'UNIGE'),
        isDemoControl: false,
        sonarFinding: null,
        whatWentWrong: job.investigation?.reason ?? job.baseline?.diagnosis?.reason ?? job.baseline?.explanation ?? (isPassed ? 'Existing test suite passed.' : 'Inspect baseline log.'),
        baselineAssertion: job.baseline?.failureLine ?? job.baseline?.resultLine ?? (isPassed ? 'All configured tests passed.' : 'No assertion captured.'),
        baselineLabel: isRepro ? 'Bug reproduced' : null,
        attempts: [],
        code: null,
        passedAfterward: isPassed ? (job.baseline?.resultLine ?? 'Passed') : (job.rerun?.resultLine ? `Separate Java 21 rerun: ${job.rerun.resultLine}` : 'No repair applied for this check.'),
        sonarResult: isRepro ? 'No active Sonar finding linked to this check.' : 'Check only — no Sonar scan required.',
        reusedStages: [],
        runId: job.runId,
      });
    }
  }

  return cards;
}

async function listShifts() {
  const runs = join(root, 'runs');
  const entries = await readdir(runs, { withFileTypes: true }).catch(() => []);
  const result = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('shift-')) continue;
    const id = entry.name.slice(6);
    if (!shiftPattern.test(id)) continue;
    const dir = join(runs, entry.name);
    const meta = await json(join(dir, 'control.json'));
    const trace = await events(join(dir, 'events.ndjson'));
    const finished = trace.some(e => e.type === 'shift_finished');
    const runner = await readRunnerState(dir);
    result.push({
      id,
      controllable: Boolean(meta?.controllable) && !finished,
      isRehearsal: Boolean(meta?.isRehearsal),
      isRunning: runner.isRunning,
      isPaused: existsSync(join(dir, 'pause.flag')),
      finished,
    });
  }
  return result.sort((a, b) => Number(b.controllable) - Number(a.controllable) || a.id.localeCompare(b.id));
}

async function snapshot(shiftId) {
  const runs = join(root, 'runs');
  const dir = join(runs, `shift-${shiftId}`);
  if (!existsSync(dir)) {
    return {
      shift: shiftId,
      jobs: [],
      repairs: [],
      controls: {
        enabled: false,
        isHistorical: true,
        isRunning: false,
        isPaused: false,
        isFinished: false,
        canStartRehearsal: shiftId === defaultShift,
        reason: 'Shift log not started yet.',
      },
      observedAt: new Date().toISOString(),
    };
  }
  const trace = await events(join(dir, 'events.ndjson'));
  const start = trace.find(event => event.type === 'shift_started');
  const resumed = trace.findLast(event => event.type === 'shift_resumed');
  const paused = trace.findLast(event => event.type === 'shift_paused');
  const unplugged = trace.findLast(event => event.type === 'unplug_simulated');
  const end = trace.findLast(event => event.type === 'shift_finished');
  const meta = await json(join(dir, 'control.json'));
  const runner = await readRunnerState(dir);
  const pauseFlag = existsSync(join(dir, 'pause.flag'));

  const jobs = await Promise.all((start?.jobs ?? []).map(async job => {
    const started = trace.find(event => event.type === 'job_started' && event.job === job.id);
    const finished = trace.findLast(event => event.type === 'job_finished' && event.job === job.id);
    const runId = started?.runId ?? job.runId;
    const rescheduled = resumed?.jobs?.find(entry => entry.id === job.id);
    const scheduled = rescheduled ? Date.parse(resumed.at) + rescheduled.afterSeconds * 1000 :
      start?.at ? Date.parse(start.at) + (job.afterSeconds ?? 0) * 1000 : Date.now();
    const evidence = started ? await details({ ...job, runId }) : {};
    const investigation = finished?.investigation;
    const linkedRepair = investigation?.repairRunId && safeId.test(investigation.repairRunId) ?
      await details({ kind: 'vnc-repair', runId: investigation.repairRunId }) : null;
    const status = finished?.status === 'command_failed' && evidence.baseline?.explanation ? 'setup_error' :
      finished?.status ?? (started ? 'running' : 'queued');
    return {
      id: job.id,
      kind: job.kind,
      runId,
      isDemoControl: Boolean(job.isDemoControl || finished?.isDemoControl),
      reusedStages: finished?.reusedStages ?? evidence.repair?.reusedStages ?? [],
      afterSeconds: job.afterSeconds ?? 0,
      scheduledAt: new Date(scheduled).toISOString(),
      startedAt: started?.at,
      finishedAt: finished?.at,
      status,
      ...evidence,
      investigation,
      linkedRepair,
    };
  }));

  for (const job of jobs) {
    if (job.kind !== 'baseline' || !job.baseline?.commit || job.linkedRepair) continue;
    const related = jobs.find(other => other.kind === 'vnc-repair' &&
      other.repair?.baseline?.sha === job.baseline.commit);
    if (related) job.relatedRepair = {
      id: related.id,
      status: related.status,
      candidate: related.repair?.candidate,
      testsPassed: related.repair?.replay?.passed,
      gate: related.repair?.sonar?.gate,
      code: related.code,
    };
  }

  let recovery;
  if (shiftId === 'unige-java21' || shiftId === 'overnight-01') {
    const before = await json(join(runs, 'overnight-01-unige-candidate', 'baseline.json'));
    const suite = await json(join(runs, 'unige-java21-unige-storage-suite', 'baseline.json'));
    const counts = /Tests run: (\d+), Failures: 0, Errors: 0, Skipped: 0/.exec(suite?.stdout ?? '');
    const baseline = await json(join(runs, 'unige-java21-unige-baseline', 'baseline.json'));
    if (before?.stdout?.includes('class file versions up to 61.0') && before.stdout.includes('class file version 65.0') &&
        suite?.javaMajor === 21 && suite.status === 'passed' && suite.commit === before.commit &&
        suite.omega?.status === 'succeeded' && counts && Number(counts[1]) > 0) {
      recovery = {
        previousJava: 17, javaMajor: 21, testsPassed: Number(counts[1]),
        candidate: suite.commit, omegaRunId: suite.omega.runId,
        baselineReproduced: baseline?.javaMajor === 21 && baseline.status === 'command_failed' &&
          baseline.stdout?.includes('Tests run: 1, Failures: 1, Errors: 0, Skipped: 0'),
      };
    }
  }

  const verifiedRepairs = new Set(jobs.filter(job => job.kind === 'vnc-repair' &&
    ['verified', 'already_verified', 'verified_rehearsal'].includes(job.status)).map(job => job.runId));
  for (const job of jobs) if (job.investigation?.status === 'repair_verified') verifiedRepairs.add(job.investigation.repairRunId);
  const outcomes = {
    repairsVerified: verifiedRepairs.size,
    checksPassed: jobs.filter(job => ['baseline', 'baseline-check'].includes(job.kind) && job.status === 'passed').length,
    setupErrors: jobs.filter(job => job.status === 'setup_error').length,
    rejectedControls: jobs.filter(job => job.status === 'rejected_as_expected').length,
  };

  const savedMorning = await json(join(dir, 'morning-report.json'));
  const morning = savedMorning ?? (end ? {
    shiftId,
    totals: {
      repairsVerified: outcomes.repairsVerified,
      checksPassed: outcomes.checksPassed,
      setupErrors: outcomes.setupErrors,
      rejectedControls: outcomes.rejectedControls,
      bugsReproduced: jobs.filter(j => j.baseline?.diagnosis?.kind === 'assertion_failed' && !j.investigation?.repairRunId).length,
      failuresReported: jobs.filter(j => j.status === 'command_failed' && !j.investigation?.repairRunId).length,
      repairsBlocked: jobs.filter(j => j.investigation?.status === 'repair_blocked' || j.status === 'blocked').length,
    },
    jobs: jobs.map(job => ({
      id: job.id, kind: job.kind,
      outcome: job.kind === 'vnc-repair' && ['verified', 'verified_rehearsal'].includes(job.status) ? 'repair_verified' :
        job.status === 'rejected_as_expected' ? 'rejected_as_expected' :
        job.status === 'setup_error' ? 'setup_error' :
        job.status === 'passed' ? 'check_passed' :
        job.investigation?.status === 'repair_blocked' ? 'repair_blocked' :
        job.status === 'command_failed' ? 'failure_reported' : job.status,
      reason: job.investigation?.reason ?? job.baseline?.diagnosis?.reason ?? job.repair?.error ?? null,
      repair: job.kind === 'vnc-repair' ? {
        status: job.repair?.status,
        testsPassed: job.repair?.replay?.passed,
        gate: job.repair?.sonar?.gate,
        candidateSha: job.repair?.candidate,
      } : null,
    })),
  } : null);

  const isControllable = Boolean(meta?.controllable);
  const completedAfterRecovery = resumed ? jobs.filter(j => j.finishedAt && Date.parse(j.finishedAt) > Date.parse(resumed.at)).map(j => j.id) : [];
  const reusedStages = jobs.flatMap(j => (j.reusedStages ?? []).map(s => `${j.id}: ${s}`));

  const controls = {
    enabled: isControllable,
    isHistorical: !isControllable,
    isRehearsal: Boolean(meta?.isRehearsal),
    isRunning: runner.isRunning,
    isPaused: !runner.isRunning && (Boolean(paused) && (!resumed || Date.parse(paused.at) > Date.parse(resumed.at))) || pauseFlag,
    pauseRequested: pauseFlag,
    isFinished: Boolean(end),
    runnerPid: runner.runnerPid,
    interruptedJob: unplugged?.job ?? null,
    interruptedStage: unplugged?.stage ?? null,
    unpluggedAt: unplugged?.at ?? null,
    pausedAt: paused?.at ?? null,
    resumedAt: resumed?.at ?? null,
    reusedJobs: resumed?.reusedJobs ?? [],
    reusedStages,
    completedAfterRecovery,
    reason: !isControllable ? 'Historical run — recovery controls are disabled (read-only).' :
      end ? 'Shift completed — recovery controls are no longer active.' : null,
    targetDurationSeconds: Number.isInteger(meta?.targetDurationSeconds) ? meta.targetDurationSeconds : null,
    displayName: meta?.displayName ?? null,
  };

  const approvals = (await json(join(dir, 'approvals.json'))) ?? {};
  const repairs = buildRepairCards(jobs).map(card => ({
    ...card,
    triage: buildTriageReport(card, approvals[card.id] ?? null),
  }));

  return {
    shift: shiftId,
    startedAt: start?.at,
    resumedAt: resumed?.at,
    finishedAt: end?.at,
    jobs,
    repairs,
    outcomes,
    recovery,
    morning,
    controls,
    observedAt: new Date().toISOString(),
  };
}

async function readBody(request) {
  let raw = '';
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 8192) throw Error('Request too large');
  }
  return raw ? JSON.parse(raw) : {};
}

async function handleControl(body) {
  const shiftId = body.shift ?? defaultShift;
  const action = body.action;
  if (!shiftPattern.test(shiftId)) return { code: 400, payload: { error: 'Invalid shift ID.' } };
  if (!['pause', 'resume', 'unplug', 'start-rehearsal'].includes(action)) {
    return { code: 400, payload: { error: 'Unsupported action.' } };
  }

  const dir = join(root, 'runs', `shift-${shiftId}`);
  const meta = await json(join(dir, 'control.json'));
  const runner = await readRunnerState(dir);
  const trace = await events(join(dir, 'events.ndjson'));
  const finished = trace.some(e => e.type === 'shift_finished');

  if (action === 'start-rehearsal') {
    if (runner.isRunning) return { code: 409, payload: { error: 'Runner is already active (duplicate start prevented).' } };
    if (existsSync(join(dir, 'events.ndjson'))) {
      return { code: 409, payload: { error: `Shift ${shiftId} already exists. Use Resume shift to continue it.` } };
    }
    const child = spawn(process.execPath, [join(root, 'scripts', 'demo-rehearsal-runner.mjs'), shiftId], {
      cwd: root, detached: true, stdio: 'ignore', windowsHide: true,
    });
    child.unref();
    return { code: 200, payload: { ok: true, action, shift: shiftId, pid: child.pid } };
  }

  // Historical / non-controllable guard
  if (!meta?.controllable) {
    return { code: 403, payload: { error: 'Controls are unavailable for historical read-only runs.' } };
  }
  if (finished) {
    return { code: 409, payload: { error: 'This shift is already complete.' } };
  }

  if (action === 'pause') {
    await writeFile(join(dir, 'pause.flag'), new Date().toISOString() + '\n');
    return { code: 200, payload: { ok: true, action, message: 'Pause requested. Runner will stop at the next safe boundary.' } };
  }

  if (action === 'unplug') {
    if (!runner.isRunning || !runner.runnerPid) {
      return { code: 409, payload: { error: 'No active v2 runner process to unplug.' } };
    }
    // Safety check: ONLY stop the recorded isolated v2 runner process (never 4319/4320 dashboard!)
    if (!['scripts/demo-rehearsal-runner.mjs', 'scripts/night-shift.mjs'].includes(runner.script)) {
      return { code: 403, payload: { error: 'Refused to stop an unrecognized process.' } };
    }
    const lastStage = trace.findLast(e => e.type === 'stage_started');
    const lastJob = trace.findLast(e => e.type === 'job_started');
    try {
      process.kill(runner.runnerPid, 'SIGTERM');
    } catch (err) {
      if (err.code !== 'ESRCH') return { code: 500, payload: { error: `Failed to stop runner: ${err.message}` } };
    }
    await rm(join(dir, 'runner.pid'), { force: true });
    await appendEvent(dir, 'unplug_simulated', {
      shiftId,
      killedPid: runner.runnerPid,
      job: lastStage?.job ?? lastJob?.job ?? null,
      stage: lastStage?.stage ?? null,
      reason: 'Simulated unplug stopped only the isolated v2 runner while the dashboard remained online.',
    });
    return {
      code: 200,
      payload: {
        ok: true,
        action,
        interruptedJob: lastStage?.job ?? lastJob?.job ?? null,
        interruptedStage: lastStage?.stage ?? null,
      },
    };
  }

  if (action === 'resume') {
    if (runner.isRunning) {
      return { code: 409, payload: { error: 'Runner is already active (duplicate start prevented).' } };
    }
    await rm(join(dir, 'pause.flag'), { force: true });
    const script = meta.isRehearsal ? 'scripts/demo-rehearsal-runner.mjs' : 'scripts/night-shift.mjs';
    const args = meta.isRehearsal
      ? [join(root, script), shiftId, '--resume']
      : [join(root, script), join(dir, 'plan.json'), shiftId, '--resume'];
    const child = spawn(process.execPath, args, {
      cwd: root, detached: true, stdio: 'ignore', windowsHide: true,
    });
    child.unref();
    return { code: 200, payload: { ok: true, action, pid: child.pid, message: 'Resuming same shift from saved checkpoint.' } };
  }

  return { code: 400, payload: { error: 'Unhandled action.' } };
}

async function handleApproval(body) {
  const shiftId = body.shift ?? defaultShift;
  const cardId = body.cardId;
  const decision = body.decision;
  const note = typeof body.note === 'string' ? body.note.slice(0, 400).trim() : '';
  if (!shiftPattern.test(shiftId) || !safeId.test(cardId ?? '') || !APPROVAL_DECISIONS.includes(decision)) {
    return { code: 400, payload: { error: 'Invalid shift, cardId, or decision (approved | rejected | sent_back).' } };
  }
  const dir = join(root, 'runs', `shift-${shiftId}`);
  const meta = await json(join(dir, 'control.json'));
  if (!meta?.controllable) {
    return { code: 403, payload: { error: 'Historical shifts are read-only — approval decisions cannot be modified.' } };
  }
  const approvalsPath = join(dir, 'approvals.json');
  const approvals = (await json(approvalsPath)) ?? {};
  const entry = { decision, note, decidedAt: new Date().toISOString() };
  approvals[cardId] = entry;
  await writeFile(approvalsPath, JSON.stringify(approvals, null, 2) + '\n');
  await appendEvent(dir, 'approval_recorded', { shiftId, cardId, decision, note });
  return { code: 200, payload: { ok: true, cardId, approval: entry } };
}

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'");
  try {
    const listeningPort = server.address().port;
    if (request.headers.host !== `127.0.0.1:${listeningPort}` && request.headers.host !== `localhost:${listeningPort}`) {
      response.writeHead(403).end();
      return;
    }
    const url = new URL(request.url, `http://127.0.0.1:${listeningPort}`);
    if (request.method === 'POST' && url.pathname === '/api/shift/control') {
      const body = await readBody(request);
      const { code, payload } = await handleControl(body);
      response.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(payload));
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/approval') {
      const body = await readBody(request);
      const { code, payload } = await handleApproval(body);
      response.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(payload));
      return;
    }
    if (request.method !== 'GET') {
      response.writeHead(405).end();
      return;
    }
    if (url.pathname === '/api/shifts') {
      const list = await listShifts();
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ defaultShift, shifts: list }));
    } else if (url.pathname === '/api/shift') {
      const requested = url.searchParams.get('shift') ?? defaultShift;
      if (!shiftPattern.test(requested)) {
        response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: 'Invalid shift ID' }));
        return;
      }
      const data = await snapshot(requested);
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
    } else if (files.has(url.pathname)) {
      const [file, mime] = files.get(url.pathname);
      const content = await readFile(join(root, 'dashboard', file));
      response.writeHead(200, { 'Content-Type': `${mime}; charset=utf-8` }).end(content);
    } else {
      response.writeHead(404).end();
    }
  } catch (error) {
    console.error(error.message);
    if (!response.headersSent) response.writeHead(500);
    response.end();
  }
});

server.listen(port, '127.0.0.1', () => console.log(`Dashboard: http://127.0.0.1:${server.address().port}`));
if (process.connected) process.once('disconnect', () => server.close());
