# An upstream schema change modified the 'status' data type from a string to an object, causing the shipment loader to reject incoming records due to a type mismatch.

Run: run-92aa6b14-46d8-44d7-bb7d-7f04f46c565b · Package: 1 · Source: replay

## Detection

real_incident / schema_change / SEV2

The shipment loader began rejecting records after a schema modification changed the 'status' field from a string to an object, causing a type mismatch.

## Diagnosis

An upstream schema change modified the 'status' data type from a string to an object, causing the shipment loader to reject incoming records due to a type mismatch.

Evidence: E5, E2

Confidence rubric: 85/100

### Causal chain

- The upstream source schema was modified, changing the 'status' field type from string to object. [E5]
- The shipment loader encountered incoming records where the status field was an object instead of the expected string. [E2]
- The loader rejected the invalid records, causing an increase in loader rejects and triggering an operational alert. [E3, E1]

### Missing evidence

- None recorded

## Recommendation

The shipment loader began rejecting records after an upstream schema change modified the 'status' field from a string to an object.

Evidence: E2, E5

### Proposed change

Update the shipment loader schema definition and data ingestion logic to accept the new object structure for the 'status' field, or coordinate with the upstream source team to revert the schema change if it was unintentional.

### Impact

Resolves record rejections, restores normal operational ingestion for shipment data, and ensures incoming records comply with the expected schema.

### Risks

- Downstream analytics or storage systems expecting the 'status' field to be a string may break if the object format is ingested without corresponding updates.
- Reverting the upstream change might disrupt any producers that have already adapted to the new object status type.

### Validation

- Verify that the shipment loader successfully ingests incoming records without validation errors.
- Confirm that the loader rejects metric drops back to zero.
- Check downstream tables to ensure the status field is populated correctly.

### Rollback

- Revert the shipment loader configuration or code change back to expecting a string type if the upstream source reverts its change.
- Reprocess any quarantined or dead-lettered records once the correct schema is enforced.

### Alternatives

- Implement a transformation layer in the ingestion pipeline to coerce the incoming object status into a string representation if downstream consumers strictly require a string.
- Maintain the schema mismatch while requesting the upstream source to fix their data publication.

## Retrieved evidence

- E1 · alert · message · Shipment loader reports rejected records
- E2 · loader.log · L1 · 2026-12-28T12:10:00Z shipment-loader rejected status: expected string, got object
- E3 · metrics.csv · L1 · 2026-12-28T12:15:00Z loader rejects rose from 0 to 250 after schema publication
- E4 · schema-history.txt · L1 · 2026-12-28T12:00:00Z status was a string
- E5 · schema-history.txt · L2 · 2026-12-28T12:05:00Z source changed status from string to object

## Human review

This is the immutable proposal. Review decisions are stored separately.

Read-only · 0 changes applied

