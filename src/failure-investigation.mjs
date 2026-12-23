const pinnedVnc = '71bf1b2e06b1e2d2f22e2291f1601795e7078f10';
const pinnedUnige = '3b32e78469485efe0dafc32a78e7e40d0835eb2e';

export function classifyBaseline(baseline) {
  const output = `${baseline.stdout ?? ''}\n${baseline.stderr ?? ''}`;
  const totals = [...output.matchAll(/Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+)/g)].at(-1);
  const counts = totals ? { tests: Number(totals[1]), failures: Number(totals[2]), errors: Number(totals[3]), skipped: Number(totals[4]) } : null;
  const result = (kind, reason, repair = null) => ({ kind, reason, counts, repair });
  if (baseline.errorCode === 'JAVA_SETUP' || /compiled by a more recent version of the Java Runtime|UnsupportedClassVersionError|invalid target release/i.test(output)) {
    return result('setup_error', 'Select the JDK required by this repository and rerun the test.');
  }
  if (baseline.timedOut || baseline.status === 'execution_error' || counts?.tests === 0 ||
      (counts && counts.tests === counts.skipped)) {
    return result('setup_error', 'No test outcome was established. Check test selection, dependencies, or the runner.');
  }
  if (baseline.status === 'passed' && baseline.exitCode === 0 && !counts?.failures && !counts?.errors) {
    return result('passed', 'The test command passed.');
  }
  if (baseline.status === 'command_failed' && counts?.failures > 0 && counts.errors === 0) {
    const supported = baseline.commit === pinnedVnc && counts.failures === 1 &&
      output.includes('ClientEventHandlerTest.stop preserves caller interruption while stopping the worker');
    if (supported) return result('assertion_failed', 'VNC shutdown lost the caller’s interrupt flag.', 'vnc-interrupt');
    if (baseline.commit === pinnedUnige && output.includes('FileStorageServiceTest.saveImage_s3PutFails_preservesCause:181') &&
        output.includes('but was: <null>')) {
      return result('assertion_failed', 'UNIGE storage dropped the original exception cause. Review the pinned candidate.');
    }
    return result('assertion_failed', 'A test assertion failed. Review the baseline output to locate the failing assertion.');
  }
  if (counts?.errors > 0) return result('test_error', 'The test runner reported an error before an assertion could establish the cause.');
  return result('unclassified', 'The command failed without a supported test summary. Inspect the saved baseline output.');
}

export async function investigateFailure(baseline, repairVnc) {
  const diagnosis = classifyBaseline(baseline);
  const evidence = { baselineRunId: baseline.runId, baselineSha: baseline.commit, diagnosis };
  if (diagnosis.kind !== 'assertion_failed' || !diagnosis.repair || !repairVnc) {
    return { ...evidence, status: diagnosis.kind === 'passed' ? 'passed' : 'reported',
      action: diagnosis.repair ? 'Run with automatic repair enabled to attempt the supported VNC fix.' : diagnosis.reason };
  }
  const { runId, receipt } = await repairVnc(baseline);
  const testedSha = receipt?.steps?.replay?.testedSha;
  const candidate = receipt?.steps?.repair?.candidate;
  const sonar = receipt?.steps?.verify;
  const verified = receipt?.status === 'verified' && receipt.steps.discover?.sha === baseline.commit &&
    /^[a-f0-9]{40}$/.test(testedSha ?? '') && candidate === testedSha && sonar?.sha === testedSha &&
    sonar.gate === 'OK' && receipt.steps.replay.passed > 0;
  return { ...evidence, status: verified ? 'repair_verified' : 'repair_blocked', repairRunId: runId,
    candidate, testedSha, testsPassed: receipt?.steps?.replay?.passed, sonarSha: sonar?.sha, gate: sonar?.gate,
    action: verified ? 'Review the verified candidate commit.' : 'Inspect the repair receipt for the failed check.' };
}
