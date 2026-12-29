# A recent code release removed the null guard for an optional carrier field, causing the parser to throw an unhandled exception when it attempted to dereference carrier.name on a record where carrier is null.

Run: run-b1961f06-cff4-4ea5-8741-59e82515f923 · Package: 1 · Source: replay

## Detection

real_incident / code_defect / SEV2

The event parser crashed due to a code defect where a null guard on an optional carrier field was removed in a recent release, causing an unhandled exception when attempting to read carrier.name on a null record.

## Diagnosis

A recent code release removed the null guard for an optional carrier field, causing the parser to throw an unhandled exception when it attempted to dereference carrier.name on a record where carrier is null.

Evidence: E3, E4, E2

Confidence rubric: 75/100

### Causal chain

- A parser release removed the null guard on the optional carrier field. [E3, E4]
- The event-parser encountered a record with carrier=null and threw an exception while trying to read carrier.name. [E2]

### Missing evidence

- None recorded

## Recommendation

The event parser crashed due to a code defect where the null guard on an optional carrier field was removed in a recent release, leading to an unhandled exception when attempting to read carrier.name on a null record.

Evidence: E3, E2

### Proposed change

Restore the null guard on the optional carrier field in the parser codebase to safely handle records where carrier is null before attempting to access carrier.name.

### Impact

Resolves the parser crash and prevents unhandled exceptions when processing records containing a null carrier field.

### Risks

- Potential regression if other optional nested fields were simultaneously modified or mishandled in the same release.
- Brief downtime during the deployment of the patch.

### Validation

- Deploy the patched parser version to a staging environment.
- Send synthetic test payloads containing carrier=null and verify that the parser successfully processes them without throwing an exception.

### Rollback

- Revert the patch and roll back to the previous faulty release if secondary issues arise, though this would reintroduce the crash.

### Alternatives

- Implement optional chaining or try-catch block around the carrier field decoding logic to gracefully handle missing or null carrier structures.

## Retrieved evidence

- E1 · alert · message · Parser crashed while decoding an optional field
- E2 · parser.log · L1 · 2026-12-28T12:07:00Z event-parser throws while reading carrier.name on a record with carrier=null
- E3 · changes.txt · L1 · 2026-12-28T12:04:00Z Parser release removed null guard on optional carrier field
- E4 · repo/parser.js · L1 · 2026-12-28T12:04:00Z Release dereferences optional carrier.name without the former guard

## Human review

This is the immutable proposal. Review decisions are stored separately.

Read-only · 0 changes applied

