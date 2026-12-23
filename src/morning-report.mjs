const sha = /^[a-f0-9]{40}$/;

function repairResult(runId, receipt) {
  if (!receipt) return { runId, status: 'missing_evidence' };
  const baselineSha = receipt.steps?.discover?.sha;
  const candidateSha = receipt.steps?.repair?.candidate;
  const testedSha = receipt.steps?.replay?.testedSha;
  const sonarSha = receipt.steps?.verify?.sha;
  const gate = receipt.steps?.verify?.gate;
  const verified = receipt.runId === runId && receipt.status === 'verified' &&
    [baselineSha, candidateSha, testedSha, sonarSha].every(value => sha.test(value ?? '')) &&
    candidateSha === testedSha && testedSha === sonarSha && gate === 'OK' &&
    Number.isInteger(receipt.steps.replay.passed) && receipt.steps.replay.passed > 0;
  return { runId, status: verified ? 'verified' : 'blocked', baselineSha, candidateSha,
    testedSha, sonarSha, gate, testsPassed: receipt.steps?.replay?.passed ?? 0,
    error: receipt.error ?? null,
    changedFiles: receipt.steps?.repair?.changedFiles ?? [],
    changePath: receipt.steps?.repair?.changePath ?? null,
    issueKey: receipt.steps?.discover?.issueKey ?? null };
}

export function summarizeShift(summary, receipts = {}) {
  if (!summary?.shiftId || !Array.isArray(summary.jobs)) throw Error('Invalid shift summary');
  const jobs = summary.jobs.map(job => {
    const repairRunId = job.kind === 'vnc-repair' ? job.runId : job.investigation?.repairRunId;
    const repair = repairRunId ? repairResult(repairRunId, receipts[repairRunId]) : null;
    const related = job.kind === 'baseline' && !repairRunId && job.baselineSha ?
      Object.entries(receipts).find(([id, receipt]) => repairResult(id, receipt).status === 'verified' &&
        receipt.steps?.discover?.sha === job.baselineSha) : null;
    const setup = job.investigation?.diagnosis === 'setup_error' ||
      ['setup_error', 'execution_error'].includes(job.status);
    const outcome = repair?.status === 'verified' ? 'repair_verified' :
      setup ? 'setup_error' : repair ? 'repair_blocked' :
      related && job.status === 'command_failed' ? 'bug_reproduced' :
      job.status === 'passed' ? 'check_passed' :
      job.status === 'command_failed' ? 'failure_reported' : job.status;
    return { id: job.job, kind: job.kind, runId: job.runId, testStatus: job.status,
      diagnosis: job.investigation?.diagnosis ?? null,
      reason: repair?.status === 'blocked' && repair.error ? repair.error :
        job.investigation?.reason ?? null, outcome, repair,
      relatedRepairRunId: related?.[0] ?? null };
  });
  const verified = new Set(jobs.filter(job => job.repair?.status === 'verified').map(job => job.repair.runId));
  return { shiftId: summary.shiftId, startedAt: summary.startedAt, finishedAt: summary.finishedAt,
    elapsedSeconds: summary.elapsedSeconds,
    totals: { jobs: jobs.length, repairsVerified: verified.size,
      checksPassed: jobs.filter(job => job.outcome === 'check_passed').length,
      bugsReproduced: jobs.filter(job => job.outcome === 'bug_reproduced').length,
      setupErrors: jobs.filter(job => job.outcome === 'setup_error').length,
      failuresReported: jobs.filter(job => job.outcome === 'failure_reported').length,
      repairsBlocked: jobs.filter(job => job.outcome === 'repair_blocked').length }, jobs };
}

const line = value => String(value ?? '').replace(/[\r\n|]/g, ' ').trim();

export function renderMorningReport(report) {
  const { totals } = report;
  const rows = report.jobs.map(job =>
    `| ${line(job.id)} | ${line(job.kind)} | ${line(job.outcome)} | ${line(job.repair?.runId ?? job.runId)} |`).join('\n');
  const repairs = report.jobs.filter(job => job.repair?.status === 'verified')
    .filter((job, index, all) => all.findIndex(other => other.repair.runId === job.repair.runId) === index)
    .map(job => `### ${line(job.id)}\n\n- Sonar issue: ${line(job.repair.issueKey)}\n- Source: ${line(job.repair.baselineSha)}\n- Candidate, tests and Sonar: ${line(job.repair.candidateSha)}\n- Tests passed: ${job.repair.testsPassed}; Sonar gate: ${line(job.repair.gate)}\n- Changed files: ${job.repair.changedFiles.map(line).join(', ') || 'See candidate commit'}\n- Diff: ${line(job.repair.changePath || `runs/${job.repair.runId}/checkout`)}\n- Receipt: runs/${line(job.repair.runId)}/repair.json`).join('\n\n');
  const blocked = report.jobs.filter(job => !['repair_verified', 'check_passed', 'bug_reproduced'].includes(job.outcome))
    .map(job => `- ${line(job.id)}: ${line(job.outcome)}${job.reason ? ` — ${line(job.reason)}` : ''}`)
    .join('\n');
  return `# NightWatch morning report: ${line(report.shiftId)}\n\n` +
    `Started: ${line(report.startedAt)}  \nFinished: ${line(report.finishedAt)}  \nElapsed: ${report.elapsedSeconds} seconds\n\n` +
    `**${totals.repairsVerified} verified repairs**, ${totals.checksPassed} passed checks, ${totals.bugsReproduced} reproduced bugs, ${totals.setupErrors} setup errors, ${totals.failuresReported} failures reported, ${totals.repairsBlocked} blocked repairs. ` +
    `A finished job is not necessarily a successful repair.\n\n` +
    `| Job | Type | Outcome | Evidence run |\n| --- | --- | --- | --- |\n${rows}\n\n` +
    `## Verified code changes\n\n${repairs || 'None in this shift.'}\n\n` +
    `## Needs review\n\n${blocked || 'No blocked or reported jobs.'}\n`;
}
