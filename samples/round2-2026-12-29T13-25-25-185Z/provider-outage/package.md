# A provider-side regional job scheduling failure in europe-west2 prevented BigQuery from scheduling and executing export jobs.

Run: run-9bc2dfcd-6d7a-4af6-9279-0ca03ab500c4 · Package: 1 · Source: replay

## Detection

real_incident / gcp_service / SEV2

An active regional incident affecting BigQuery job scheduling in europe-west2 caused exports to stall, as confirmed by provider health records and exporter logs.

## Diagnosis

A provider-side regional job scheduling failure in europe-west2 prevented BigQuery from scheduling and executing export jobs.

Evidence: E4, E3

Confidence rubric: 85/100

### Causal chain

- A provider-side incident occurred affecting BigQuery job scheduling in the europe-west2 region. [E4]
- BigQuery scheduling became unavailable in europe-west2, causing export jobs to stall. [E3, E1]

### Missing evidence

- None recorded

## Recommendation

BigQuery exports are stalled in the europe-west2 region due to a provider-side regional job scheduling failure.

Evidence: E1, E4

### Proposed change

Propose bounded read only: Monitor provider health status and regional BigQuery job availability without applying any infrastructure or configuration changes.

### Impact

Exports in europe-west2 will remain stalled until the provider resolves the underlying regional scheduling outage.

### Risks

- Applying premature configuration changes may introduce secondary errors while the provider is experiencing an outage.
- Retrying heavy export workloads aggressively against a degraded regional scheduler could trigger rate limits.

### Validation

- Verify provider health dashboard status for europe-west2.
- Check subsequent exporter logs to confirm successful job scheduling once the incident is resolved.

### Rollback

- No changes are proposed; therefore, no rollback is required.

### Alternatives

- Temporarily reroute export workloads to an unaffected region if multi-region redundancy and data residency policies permit.

## Retrieved evidence

- E1 · alert · message · BigQuery exports stalled in one region
- E2 · exporter.log · L2 · 2026-12-28T12:11:00Z same job shape succeeded in unaffected region
- E3 · exporter.log · L1 · 2026-12-28T12:06:00Z BigQuery scheduling unavailable for europe-west2
- E4 · provider-health.txt · L1 · 2026-12-28T12:03:00Z Provider reports active regional BigQuery job scheduling incident affecting europe-west2

## Human review

This is the immutable proposal. Review decisions are stored separately.

Read-only · 0 changes applied

