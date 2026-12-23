// Builds a structured 5-stage Triage Zero investigation & approval report
// by delegating dynamically to the generic read-only investigator engine.

import { investigateIncident } from './investigator.mjs';

export const APPROVAL_DECISIONS = ['approved', 'rejected', 'sent_back'];

export function buildTriageReport(card, approval = null) {
  const isControl = Boolean(card.isDemoControl);
  const isCheck = card.kind === 'check_passed';
  const evidenceRefs = [
    card.sonarFinding?.issueKey ? `sonar:${card.sonarFinding.issueKey}` : null,
    card.candidateSha ? `commit:${card.candidateSha}` : null,
    card.runId ? `run:${card.runId}` : null,
  ].filter(Boolean);

  if (isControl) {
    const base = investigateIncident({
      id: card.id ?? 'control',
      title: card.title ?? 'Negative control',
      text: `${card.whatWentWrong ?? ''}\n${card.passedAfterward ?? ''}\n${card.sonarResult ?? ''}`,
      evidenceRefs,
      approval,
    });
    return {
      ...base,
      observe: {
        ...base.observe,
        verdict: 'False alarm (demo control)',
        domain: 'Guardrail / Verification Pipeline',
        severity: 'Low',
      },
      approval: {
        status: approval?.decision && APPROVAL_DECISIONS.includes(approval.decision) ? approval.decision : 'pending_review',
        decidedAt: approval?.decidedAt ?? null,
        note: approval?.note ?? '',
      },
    };
  }

  if (isCheck) {
    const base = investigateIncident({
      id: card.id ?? 'check',
      title: card.title ?? 'Healthy check',
      text: card.passedAfterward ?? 'Configured test suite passed.',
      evidenceRefs,
      approval,
    });
    return {
      ...base,
      observe: {
        ...base.observe,
        verdict: 'Healthy check (no incident)',
        domain: 'Regression Verification',
        severity: 'Info',
      },
      approval: {
        status: approval?.decision && APPROVAL_DECISIONS.includes(approval.decision) ? approval.decision : 'pending_review',
        decidedAt: approval?.decidedAt ?? null,
        note: approval?.note ?? '',
      },
    };
  }

  const combinedText = [
    card.title,
    card.sonarFinding ? `${card.sonarFinding.rule} at ${card.sonarFinding.file ?? ''}:${card.sonarFinding.line ?? ''}` : '',
    card.whatWentWrong,
    card.baselineAssertion,
    card.passedAfterward,
    card.sonarResult,
    card.error,
  ].filter(Boolean).join('\n');

  const report = investigateIncident({
    id: card.id ?? 'incident',
    title: card.title ?? 'Incident',
    text: combinedText,
    evidenceRefs,
    approval,
  });

  // Preserve verified human-approval status strictly
  return {
    ...report,
    approval: {
      status: approval?.decision && APPROVAL_DECISIONS.includes(approval.decision) ? approval.decision : 'pending_review',
      decidedAt: approval?.decidedAt ?? null,
      note: approval?.note ?? '',
    },
  };
}
