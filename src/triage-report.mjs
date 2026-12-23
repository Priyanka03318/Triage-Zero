// Builds a structured 5-stage Triage Zero investigation & approval report
// from real saved repair, baseline, or negative-control evidence.

export const APPROVAL_DECISIONS = ['approved', 'rejected', 'sent_back'];

export function buildTriageReport(card, approval = null) {
  const isControl = Boolean(card.isDemoControl);
  const isVerified = card.tone === 'good' && card.kind === 'repair';
  const isBlocked = card.kind === 'repair' && card.tone === 'bad';
  const isSetup = card.kind === 'setup_error';
  const isCheck = card.kind === 'check_passed';
  const isRepro = card.kind === 'bug_reproduced';

  // 1. Observe and Detect
  const observe = isControl
    ? {
        verdict: 'False alarm (demo control)',
        domain: 'Guardrail / Verification Pipeline',
        severity: 'Low',
        signal: 'Deliberately malformed candidate submitted to verify safety checks.',
      }
    : isSetup
      ? {
          verdict: 'False alarm (environment/setup)',
          domain: 'Build / Runtime Configuration',
          severity: 'Medium',
          signal: card.whatWentWrong || 'Test runner failed due to JDK/setup mismatch, not application code.',
        }
      : isCheck
        ? {
            verdict: 'Healthy check (no incident)',
            domain: 'Regression Verification',
            severity: 'Info',
            signal: card.passedAfterward || 'Configured test suite passed.',
          }
        : {
            verdict: 'Real incident',
            domain: 'Concurrency / Reliability (Shutdown Interrupt Handling)',
            severity: isRepro || isBlocked || isVerified ? 'High' : 'Medium',
            signal: card.sonarFinding
              ? `${card.sonarFinding.rule} at ${card.sonarFinding.file ?? 'target file'}:${card.sonarFinding.line ?? '?'}`
              : (card.baselineAssertion || 'Reproduced test assertion failure.'),
          };

  // 2. Investigate
  const hypotheses = isControl
    ? [
        { statement: 'Safety validator rejects patches omitting interrupt restore.', status: 'confirmed', evidence: card.passedAfterward },
        { statement: 'Stale/unmatched Sonar revision is accepted as valid.', status: 'ruled_out', evidence: card.sonarResult },
      ]
    : isSetup
      ? [
          { statement: 'Failure is caused by a product code regression.', status: 'ruled_out', evidence: 'No test assertions executed; build/runtime mismatch occurred first.' },
          { statement: 'Failure is caused by JDK/environment mismatch.', status: 'confirmed', evidence: card.whatWentWrong },
        ]
      : isCheck
        ? [
            { statement: 'Regression introduced in configured suite.', status: 'ruled_out', evidence: card.passedAfterward },
          ]
        : [
            { statement: 'InterruptedException swallowed inside catch block drops caller interrupt status.', status: 'confirmed', evidence: card.baselineAssertion },
            { statement: 'Failure is a flaky timeout unrelated to interrupt flag.', status: 'ruled_out', evidence: 'Deterministic failure in ClientEventHandlerTest.stop on pinned baseline SHA.' },
            { statement: 'Sonar finding is a stale scan from an earlier commit.', status: isVerified ? 'ruled_out' : 'open', evidence: card.sonarResult },
          ];

  const dependencies = isControl
    ? ['src/candidate-statement.mjs', 'src/sonar-evidence.mjs', 'src/repair-workflow.mjs']
    : isSetup
      ? ['src/java-runtime.mjs', 'Maven / JDK runtime', 'cases/unige/']
      : [
          card.sonarFinding?.file ?? 'ClientEventHandler.java',
          'ClientEventHandlerTest',
          'Maven Surefire (JDK 17)',
          'SonarQube Cloud (java:S2142)',
        ];

  const timeline = isControl
    ? ['Control patch submitted', 'Candidate validator inspected diff', 'Commit-matching guard checked revision']
    : isSetup
      ? ['Baseline job started', 'Runtime/setup error detected', 'No source code modified']
      : [
          'Sonar finding discovered on pinned baseline SHA',
          'Baseline assertion reproduced bug',
          card.attempts?.length ? `Tirion proposed ${card.attempts.length} candidate(s)` : 'Proposal stage pending',
          isVerified ? 'Regression + full suite passed (86/86)' : 'Replay incomplete or blocked',
          isVerified ? 'Sonar quality gate OK on exact tested SHA' : 'Sonar verification pending or blocked',
        ];

  // 3. Diagnose
  const diagnose = isControl
    ? {
        rootCause: 'Deliberately invalid candidate patch omits Thread.currentThread().interrupt().',
        causalChain: [
          'Negative control injects empty catch block',
          'Statement validator checks required interrupt-preserving behavior',
          'Guard blocks commit and marks control Rejected as expected',
        ],
        confidence: { level: 'High', score: 95, basis: 'Deterministic rule-based negative control.' },
        evidenceRefs: [card.runId].filter(Boolean),
      }
    : isSetup
      ? {
          rootCause: card.whatWentWrong || 'Environment/JDK version mismatch prevented test execution.',
          causalChain: [
            'Job invoked with incompatible JDK major version',
            'Compiler/JVM raised class-file version mismatch',
            'Classifier flagged setup_error and withheld code changes',
          ],
          confidence: { level: 'High', score: 92, basis: 'Matched explicit Java runtime error signature.' },
          evidenceRefs: [card.runId].filter(Boolean),
        }
      : {
          rootCause: 'ClientEventHandler.stop() catches InterruptedException from join(1000) without restoring the caller thread interrupt flag.',
          causalChain: [
            'Caller thread is interrupted during shutdown',
            'framebufferUpdateLoop.join(1000) throws InterruptedException and clears interrupt flag',
            'Empty catch block swallows the exception',
            'Caller observes Thread.currentThread().isInterrupted() == false (S2142 violation)',
          ],
          confidence: isVerified
            ? { level: 'High', score: 96, basis: 'Reproduced baseline failure, 86/86 tests passed after fix, and Sonar gate OK on same SHA.' }
            : isBlocked
              ? { level: 'Medium', score: 65, basis: 'Failure reproduced and Sonar issue located, but no valid candidate cleared guards.' }
              : { level: 'Medium', score: 70, basis: 'Assertion failure matches pinned S2142 pattern; awaiting full verification.' },
          evidenceRefs: [card.sonarFinding?.issueKey, card.candidateSha, card.runId].filter(Boolean),
        };

  // 4. Recommend
  const recommend = isControl
    ? {
        remediation: 'No production change needed — keep negative control in test/demo suite.',
        risks: 'Low — isolated demo control only.',
        impact: 'Confirms safety guards reject unsafe patches and stale Sonar scans.',
        validation: 'Verified by unit tests and rehearsal run.',
        rollback: 'N/A (no code changed).',
      }
    : isSetup
      ? {
          remediation: 'Select the required JDK (e.g., JDK 21 for UNIGE, JDK 17 for VNC) and re-run the baseline.',
          risks: 'Low — environment configuration change only.',
          impact: 'Restores test execution without altering source code.',
          validation: 'Confirm Maven reports expected Java major version via preflight.',
          rollback: 'Revert JAVA_HOME / FPR_JAVA_*_HOME environment variable.',
        }
      : {
          remediation: 'Restore the interrupt flag inside catch (InterruptedException ignored) with `Thread.currentThread().interrupt();`.',
          risks: 'Low — single-line standard Java idiom; does not alter non-interrupted shutdown paths.',
          impact: 'Preserves cooperative cancellation signal for callers invoking stop().',
          validation: 'Run focused ClientEventHandlerTest regression, full 86-test suite, and SonarQube Cloud analysis on the exact candidate SHA.',
          rollback: 'Revert the single-line candidate commit (`git revert <candidate-sha>`) if any caller expects interrupted state to be cleared.',
        };

  // 5. Approval Package
  const status = approval?.decision && APPROVAL_DECISIONS.includes(approval.decision)
    ? approval.decision
    : 'pending_review';

  return {
    observe,
    investigate: { hypotheses, timeline, dependencies },
    diagnose,
    recommend,
    approval: {
      status,
      decidedAt: approval?.decidedAt ?? null,
      note: approval?.note ?? '',
    },
  };
}
