# The increase in worker concurrency dramatically amplified request volume, breaching the external API rate limit and triggering 429 status codes, which forced retries and delayed tracking synchronization.

Run: run-e4a0a6ac-eec9-4113-96fb-ee02a4f8be47 · Package: 1 · Source: replay

## Detection

real_incident / api_dependency / SEV2

Increasing the tracking worker concurrency from 2 to 30 caused requests to exceed the partner's rate limit, resulting in 429 errors and causing tracking updates to fall behind.

## Diagnosis

The increase in worker concurrency dramatically amplified request volume, breaching the external API rate limit and triggering 429 status codes, which forced retries and delayed tracking synchronization.

Evidence: E4, E2, E3

Confidence rubric: 75/100

### Causal chain

- Tracking worker concurrency was increased from 2 to 30. [E4]
- The higher request rate exceeded the external partner's capacity, resulting in rate limit violations and 429 responses. [E2, E3]
- Tracking updates fell behind as requests were throttled and delayed. [E1]

### Missing evidence

- None recorded

## Recommendation

Increasing the tracking worker concurrency from 2 to 30 caused requests to exceed the partner's rate limit, resulting in 429 errors and causing tracking updates to fall behind.

Evidence: E4, E2, E3

### Proposed change

Revert the tracking worker concurrency setting from 30 back to 2, or implement a rate limiter on the worker pool matching the external partner's allowed throughput.

### Impact

Restores normal synchronization speed by eliminating 429 rate limit errors and unnecessary retry delays.

### Risks

- Reverting concurrency back to 2 may reduce the maximum possible throughput if the partner has since increased their rate limit.
- Implementing local rate limiting requires additional configuration and testing.

### Validation

- Monitor API logs to confirm the absence of 429 rate limit errors.
- Verify that tracking synchronization lag metrics return to baseline levels.

### Rollback

- Re-apply the higher concurrency setting of 30 if the partner confirms an increased rate limit capacity.

### Alternatives

- Negotiate a higher rate limit quota with the external partner.
- Implement token-bucket rate limiting directly within the tracking worker application logic.

## Retrieved evidence

- E1 · alert · message · Tracking updates fall behind under load
- E2 · api.log · L1 · 2026-12-28T12:06:00Z Partner response 429 rate limit exceeded; Retry-After: 30
- E3 · metrics.csv · L1 · 2026-12-28T12:08:00Z Accepted requests plateaued at the partner limit after concurrency change
- E4 · changes.txt · L1 · 2026-12-28T12:02:00Z Tracking worker concurrency raised from 2 to 30

## Human review

This is the immutable proposal. Review decisions are stored separately.

Read-only · 0 changes applied

