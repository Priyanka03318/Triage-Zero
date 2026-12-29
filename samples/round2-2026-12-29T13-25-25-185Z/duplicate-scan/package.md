# The upstream producer redelivered an acknowledged partition, which injected 4800 duplicate event identifiers into the scan rollup pipeline, directly inflating the shipment scan totals above baseline.

Run: run-3fda5275-fbcc-4002-a9b5-49b98d5063bc · Package: 1 · Source: replay

## Detection

real_incident / data_quality / SEV2

An upstream producer redelivered an already acknowledged partition, causing duplicate event identifiers to increase which led to shipment scan totals exceeding the baseline.

## Diagnosis

The upstream producer redelivered an acknowledged partition, which injected 4800 duplicate event identifiers into the scan rollup pipeline, directly inflating the shipment scan totals above baseline.

Evidence: E3, E4

Confidence rubric: 75/100

### Causal chain

- An upstream producer redelivered an already acknowledged partition. [E3]
- Duplicate event identifiers increased from 0 to 4800 after the upstream delivery. [E4]
- Shipment scan totals exceeded baseline due to the duplicate events. [E1]

### Missing evidence

- None recorded

## Recommendation

An upstream producer redelivered an already acknowledged partition, introducing 4800 duplicate event identifiers that caused shipment scan totals to exceed the baseline.

Evidence: E3, E4, E1

### Proposed change

Propose bounded read-only inspection of the scan-rollup pipeline ingestion logic to verify if deduplication keys are correctly enforced on event identifiers.

### Impact

Identifies the exact ingestion vulnerability allowing duplicate events to pass through and inflate shipment scan metrics.

### Risks

- Read-only queries might temporarily utilize system resources.
- Without list_changes access, pipeline configuration history cannot be verified directly.

### Validation

- Verify deduplication logic against incoming event streams.
- Confirm metric baseline recovery after ingestion filtering is verified.

### Rollback

- Not applicable as this is a read-only advisory proposal.

### Alternatives

- Implement an upstream fix at the producer level to prevent redelivery of acknowledged partitions.
- Add a downstream deduplication stage in the scan-rollup pipeline based on event identifiers.

## Retrieved evidence

- E1 · alert · message · Shipment scan totals exceeded baseline
- E2 · run-history.log · L1 · 2026-12-28T12:10:00Z scan-rollup completed normally; no failed or skipped jobs
- E3 · producer.log · L1 · 2026-12-28T12:04:00Z Producer redelivered an already acknowledged partition
- E4 · quality-metrics.csv · L1 · 2026-12-28T12:05:00Z Duplicate event identifiers increased from 0 to 4800 after upstream delivery

## Human review

This is the immutable proposal. Review decisions are stored separately.

Read-only · 0 changes applied

