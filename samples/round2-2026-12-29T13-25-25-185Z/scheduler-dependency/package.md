# Cause remains inconclusive

Run: run-a7a268c2-738e-4102-b005-674bd1240fea · Package: 1 · Source: replay

## Detection

real_incident / pipeline_failure / SEV2

The scheduled invoice build pipeline failed to start because it was blocked waiting for the upstream dependency 'invoice-import', which failed due to partition readiness issues.

## Diagnosis



Evidence: 

Confidence rubric: 40/100

### Causal chain

- None recorded

### Missing evidence

- Detailed run history or logs for invoice-import explaining why partition readiness failed
- Source data availability logs for the target partition

## Recommendation

No remediation proposed.

## Retrieved evidence

- E1 · alert · message · Scheduled invoice build did not start
- E2 · runs.log · L2 · 2026-12-28T12:12:00Z invoice-mart blocked while waiting for invoice-import
- E3 · runs.log · L1 · 2026-12-28T12:02:00Z invoice-import failed partition readiness
- E4 · scheduler-config.txt · L1 · 2026-12-28T12:00:00Z invoice-mart requires successful invoice-import for the same partition

## Human review

This is the immutable proposal. Review decisions are stored separately.

Read-only · 0 changes applied

