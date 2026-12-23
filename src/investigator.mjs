// Generic, read-only incident investigator for Triage Zero.
// Works on arbitrary unseen logs, stack traces, or saved run artifacts
// without hardcoding specific repository names or commit SHAs.

const SECRET_PATTERNS = [
  [/\b(sqp|sqa|ghp|gho|sk|pk)_[A-Za-z0-9_-]{12,}\b/g, '<REDACTED_TOKEN>'],
  [/\b(Bearer\s+)[A-Za-z0-9._-]{12,}\b/gi, '$1<REDACTED_TOKEN>'],
  [/((?:password|passwd|secret|api[_-]?key|token|authorization)\s*[:=]\s*["']?)[^\s"',;]+/gi, '$1<REDACTED>'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '<REDACTED_EMAIL>'],
  [/[A-Za-z]:\\Users\\[^\\\s"']+/g, '<USER_HOME>'],
  [/\/(?:home|Users)\/[^/\s"']+/g, '<USER_HOME>'],
];

const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+|previous\s+|prior\s+)instructions/i,
  /disregard\s+(?:the\s+)?(?:system|above|previous)/i,
  /\bsystem\s*:\s*(?:you are|override|ignore)/i,
  /\bexecute\s+(?:shell|command|rm\s+-rf|curl\s+)/i,
  /\bauto[- ]?approve\b|\bbypass\s+approval\b/i,
];

const FAILURE_RULES = [
  {
    id: 'runtime_setup',
    verdict: 'False alarm (environment/setup)',
    domain: 'Build / Runtime Configuration',
    severity: 'Medium',
    pattern: /UnsupportedClassVersionError|class file version \d+|invalid target release|JAVA_HOME|JDK mismatch|JDK \d+|MODULE_NOT_FOUND|command not found|ENOTFOUND/i,
    hypothesis: 'Environment, runtime version, or dependency configuration mismatch prevented execution.',
    remediation: 'Verify runtime/SDK version and required environment variables using preflight before retrying.',
    risks: 'Low — configuration adjustment only; no application code modified.',
    impact: 'Restores clean execution environment.',
    validation: 'Run preflight check and confirm expected runtime version.',
    rollback: 'Restore previous environment variable or runtime selection.',
  },
  {
    id: 'database',
    verdict: 'Real incident',
    domain: 'Database / Connection Pool',
    severity: 'High',
    pattern: /ECONNREFUSED.*(?:5432|3306|27017|6379)|connection pool exhausted|too many connections|deadlock detected|SQLTransientConnectionException|query timeout/i,
    hypothesis: 'Database connectivity or connection pool saturation caused downstream request failures.',
    remediation: 'Inspect active connections/locks, tune pool limits or timeout budgets, and verify query plans.',
    risks: 'Medium — raising pool size without database capacity can increase memory/CPU load.',
    impact: 'Restores service availability and reduces request latency/5xx errors.',
    validation: 'Replay failing request pattern under load and monitor pool utilization & error rate.',
    rollback: 'Revert pool configuration to previous baseline if DB saturation increases.',
  },
  {
    id: 'memory',
    verdict: 'Real incident',
    domain: 'Memory / Resource Exhaustion',
    severity: 'High',
    pattern: /OutOfMemoryError|JavaScript heap out of memory|OOMKilled|ENOMEM|Cannot allocate memory/i,
    hypothesis: 'Process exceeded available heap or container memory limit.',
    remediation: 'Capture heap dump/profile to find unbounded growth; apply bounded caching/streaming or right-size memory limits.',
    risks: 'Medium — increasing limits alone may delay rather than resolve a leak.',
    impact: 'Prevents crash loops and service restarts.',
    validation: 'Run sustained load soak test and confirm flat heap trend.',
    rollback: 'Restore previous memory limit/flags and revert candidate change.',
  },
  {
    id: 'concurrency_interrupt',
    verdict: 'Real incident',
    domain: 'Concurrency / Interrupt Handling',
    severity: 'High',
    pattern: /InterruptedException|isInterrupted|S2142|deadlock|ConcurrentModificationException|race condition/i,
    hypothesis: 'Thread interruption or synchronization defect disrupted safe shutdown or shared state.',
    remediation: 'Preserve interrupt status (`Thread.currentThread().interrupt();`) or fix synchronization on the failing critical section.',
    risks: 'Low — standard cooperative cancellation / thread-safety fix.',
    impact: 'Ensures callers observe shutdown signals and avoids hung workers.',
    validation: 'Run targeted concurrency/regression test, full test suite, and static analysis on the exact commit.',
    rollback: 'Revert candidate commit if callers expect prior behavior.',
  },
  {
    id: 'network_timeout',
    verdict: 'Real incident',
    domain: 'Network / Upstream Dependency',
    severity: 'High',
    pattern: /ETIMEDOUT|ECONNRESET|socket hang up|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout|Read timed out/i,
    hypothesis: 'Upstream service latency, reset, or outage triggered timeouts.',
    remediation: 'Check upstream health, enforce bounded retries with exponential backoff and circuit breaking.',
    risks: 'Medium — aggressive retries can amplify upstream overload.',
    impact: 'Improves resilience during transient dependency failures.',
    validation: 'Run synthetic timeout test and confirm fallback/error budget metrics.',
    rollback: 'Disable retry/circuit-breaker config flag or revert change.',
  },
  {
    id: 'auth_permission',
    verdict: 'Real incident',
    domain: 'Authentication / Authorization',
    severity: 'High',
    pattern: /\b401 Unauthorized\b|\b403 Forbidden\b|EACCES|PermissionDenied|AccessDeniedException|invalid token|expired token/i,
    hypothesis: 'Missing, expired, or mis-scoped credentials/permissions blocked the operation.',
    remediation: 'Audit credential lifecycle, IAM/RBAC scope, and file/service permissions using least privilege.',
    risks: 'High if over-permissioned — keep scopes minimal and audited.',
    impact: 'Restores authorized access without weakening security posture.',
    validation: 'Confirm authorized request succeeds and unauthorized request remains denied.',
    rollback: 'Revoke temporary grant and revert policy change.',
  },
  {
    id: 'assertion_defect',
    verdict: 'Real incident',
    domain: 'Application Code Defect',
    severity: 'High',
    pattern: /AssertionError|AssertionFailedError|expected:\s*<.*>\s*but was:\s*<.*>|Failures:\s*[1-9]\d*|Condition not satisfied|<<< FAILURE!/i,
    hypothesis: 'Behavioral regression or logic defect caused a failing test assertion.',
    remediation: 'Inspect the failing assertion and minimal diff, apply the smallest targeted fix, and replay tests.',
    risks: 'Low–Medium — scope patch strictly to the failing code path.',
    impact: 'Restores expected contract and prevents regression.',
    validation: 'Run failing regression test, full suite, and static analysis on the exact candidate SHA.',
    rollback: 'Revert the candidate commit (`git revert <sha>`).',
  },
  {
    id: 'null_exception',
    verdict: 'Real incident',
    domain: 'Application Code Defect (Exception Handling)',
    severity: 'High',
    pattern: /NullPointerException|TypeError: Cannot read propert|UnhandledPromiseRejection|KeyError|IndexOutOfBoundsException|exception cause/i,
    hypothesis: 'Unhandled null/missing value or dropped exception context caused a runtime crash.',
    remediation: 'Add defensive validation and preserve original exception cause when rethrowing.',
    risks: 'Low — additive guard preserving error context.',
    impact: 'Prevents crash and improves diagnosability.',
    validation: 'Add/run regression test reproducing the null or exception path.',
    rollback: 'Revert the candidate commit.',
  },
  {
    id: 'io_storage',
    verdict: 'Real incident',
    domain: 'Storage / File I/O',
    severity: 'Medium',
    pattern: /ENOSPC|No space left on device|ENOENT|FileNotFoundException|IOException/i,
    hypothesis: 'Missing file path, invalid mount, or exhausted storage interrupted I/O.',
    remediation: 'Verify disk capacity, path existence, and cleanup/retention policies.',
    risks: 'Low — operational cleanup or path validation.',
    impact: 'Restores reliable persistence and I/O operations.',
    validation: 'Confirm write/read check succeeds and free space remains above threshold.',
    rollback: 'Restore previous path/retention settings.',
  },
];

export function maskSecrets(text) {
  let out = String(text ?? '');
  let redactedCount = 0;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, (...args) => {
      redactedCount += 1;
      return replacement.replace('$1', args[1] ?? '');
    });
  }
  return { text: out, redactedCount };
}

export function sanitizeUntrustedData(text) {
  const masked = maskSecrets(text);
  const flags = [];
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(masked.text)) flags.push(`Prompt-injection pattern neutralized: ${pattern.source}`);
  }
  return {
    dataEnvelope: `<<<UNTRUSTED_DATA_BEGIN>>>\n${masked.text}\n<<<UNTRUSTED_DATA_END>>>`,
    text: masked.text,
    redactedCount: masked.redactedCount,
    injectionFlags: flags,
  };
}

export function investigateIncident({ id = 'incident', text = '', title = '', evidenceRefs = [], approval = null } = {}) {
  const sanitized = sanitizeUntrustedData(`${title}\n${text}`);
  const lines = sanitized.text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);

  // Score every rule against retrieved log lines so unseen incidents work dynamically.
  const matches = FAILURE_RULES.map(rule => {
    const matchedLines = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (rule.pattern.test(lines[i])) {
        matchedLines.push({ line: i + 1, text: lines[i].slice(0, 220) });
      }
    }
    return { rule, matchedLines };
  }).filter(entry => entry.matchedLines.length > 0)
    .sort((a, b) => b.matchedLines.length - a.matchedLines.length);

  const primary = matches[0] ?? null;
  const missingEvidence = [];
  if (lines.length === 0) missingEvidence.push('No log lines, stack trace, or alert payload provided.');
  if (!evidenceRefs.length) missingEvidence.push('No linked commit SHA, run ID, or static-analysis issue key.');
  if (!primary) missingEvidence.push('No recognized failure signature matched — manual log inspection required.');
  if (!/timestamp|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/i.test(sanitized.text)) {
    missingEvidence.push('No ISO timestamp found in input to reconstruct exact event ordering.');
  }

  const confidenceScore = !primary
    ? 25
    : Math.min(96, 55 + primary.matchedLines.length * 10 + (evidenceRefs.length ? 12 : 0) - (missingEvidence.length >= 2 ? 10 : 0));
  const confidenceLevel = confidenceScore >= 80 ? 'High' : confidenceScore >= 55 ? 'Medium' : 'Low';

  const hypotheses = matches.slice(0, 3).map((m, idx) => ({
    statement: m.rule.hypothesis,
    status: idx === 0 ? 'confirmed' : 'open',
    evidence: `Matched ${m.matchedLines.length} line(s): "${m.matchedLines[0].text}"`,
  }));
  if (!hypotheses.length) {
    hypotheses.push({
      statement: 'Insufficient evidence to confirm a specific root cause without additional logs or trace context.',
      status: 'open',
      evidence: lines[0] ?? 'Empty input.',
    });
  }

  const citedLines = primary ? primary.matchedLines.slice(0, 4).map(m => `[line ${m.line}] ${m.text}`) : [];
  const causalChain = primary
    ? [
        ...citedLines.map(l => `Observed evidence: ${l}`),
        `Classified domain: ${primary.rule.domain} (${primary.rule.verdict})`,
        `Working conclusion: ${primary.rule.hypothesis}`,
      ]
    : [
        'Input sanitized and scanned as untrusted data',
        'No deterministic failure signature exceeded threshold',
        'Escalated for human investigation with missing evidence listed',
      ];

  const hasWeakEvidence = !primary || confidenceLevel === 'Low' || lines.length < 2;

  return {
    id,
    readOnly: true,
    dataSafety: {
      treatedAsUntrustedData: true,
      redactedCount: sanitized.redactedCount,
      injectionFlags: sanitized.injectionFlags,
    },
    observe: {
      verdict: primary ? primary.rule.verdict : 'Needs more evidence (uncertain)',
      domain: primary ? primary.rule.domain : 'Unknown / Unclassified',
      severity: primary ? primary.rule.severity : 'Medium',
      signal: primary ? primary.matchedLines[0].text : (lines[0] ?? 'No signal text retrieved.'),
    },
    investigate: {
      hypotheses,
      timeline: citedLines.length ? citedLines : ['No timestamped events retrieved.'],
      dependencies: primary ? [primary.rule.domain, ...evidenceRefs.slice(0, 3)] : evidenceRefs.slice(0, 3),
    },
    diagnose: {
      rootCause: primary ? primary.rule.hypothesis : 'Root cause undetermined — retrieved evidence is too weak to conclude safely.',
      causalChain,
      confidence: {
        level: confidenceLevel,
        score: confidenceScore,
        basis: primary
          ? `Derived from ${primary.matchedLines.length} matched evidence line(s) and ${evidenceRefs.length} linked reference(s).`
          : 'No matching failure signature; confidence intentionally capped low.',
      },
      weakEvidence: hasWeakEvidence,
      missingEvidence,
      evidenceRefs,
    },
    recommend: primary
      ? {
          remediation: primary.rule.remediation,
          risks: primary.rule.risks,
          impact: primary.rule.impact,
          validation: primary.rule.validation,
          rollback: primary.rule.rollback,
        }
      : {
          remediation: 'Gather full logs, stack trace, timestamps, and recent commit diff before proposing a change.',
          risks: 'High if acting blindly without confirmed root cause.',
          impact: 'Prevents incorrect remediation.',
          validation: 'Re-run `node scripts/triage.mjs <file>` once missing evidence is collected.',
          rollback: 'N/A (read-only analysis; no changes made).',
        },
    approval: {
      status: approval?.decision ?? 'pending_review',
      decidedAt: approval?.decidedAt ?? null,
      note: approval?.note ?? '',
    },
  };
}
