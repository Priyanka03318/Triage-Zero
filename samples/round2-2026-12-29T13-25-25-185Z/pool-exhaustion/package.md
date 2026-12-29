# Reducing the maximum database connection pool size from 50 to 5 restricted available connections, causing incoming requests to queue, time out, and return 503 errors.

Run: run-2778920a-7a96-4bd2-bca9-43c4d6ed2a0d · Package: 1 · Source: replay

## Detection

real_incident / infra_config_change / SEV2

The parcel lookup service experienced elevated 503 errors due to database connection exhaustion caused by a recent configuration reduction in max database connections.

## Diagnosis

Reducing the maximum database connection pool size from 50 to 5 restricted available connections, causing incoming requests to queue, time out, and return 503 errors.

Evidence: E2, E3, E4

Confidence rubric: 85/100

### Causal chain

- The maximum database connections for the parcel lookup service were reduced from 50 to 5. [E2]
- The connection pool reached its new maximum capacity with active connections at 5 and a large request queue, while network baselines remained unchanged. [E4]
- Incoming requests timed out while waiting for a database connection, leading to 503 errors and alert generation. [E1, E3]

### Missing evidence

- None recorded

## Recommendation

The parcel lookup service experienced elevated 503 errors because a configuration change reduced the maximum database connections from 50 to 5, leading to connection exhaustion, queue buildup, and request timeouts.

Evidence: E1, E2, E3

### Proposed change

Revert the maximum database connection pool size configuration for the parcel lookup service from 5 back to the previous stable value of 50.

### Impact

Restores the connection pool capacity to pre-incident levels, eliminating connection wait timeouts and resolving elevated 503 errors for parcel lookup requests.

### Risks

- Increased database connection load if the database server's max_connections limit is approached by other concurrent services.
- Potential resource contention on the database instance if traffic volume spikes simultaneously.

### Validation

- Monitor parcel lookup service logs to verify that 503 errors have ceased.
- Inspect database connection pool metrics to ensure active connections scale appropriately past 5 without queuing.
- Run smoke tests against the parcel lookup endpoint to confirm successful responses.

### Rollback

- If database resource usage spikes critically, reduce the maximum connection pool size iteratively (e.g., to 25) while investigating alternative scaling strategies.

### Alternatives

- Incrementally scale the maximum database connections to an intermediate value (e.g., 20 or 25) while monitoring database health metrics.
- Optimize query performance to reduce the duration that each database connection is held, lowering overall pool pressure.

## Retrieved evidence

- E1 · alert · message · Parcel lookup returns elevated 503 errors
- E2 · config-history.txt · L1 · 2026-12-28T12:03:00Z parcel-lookup max database connections changed from 50 to 5
- E3 · service.log · L1 · 2026-12-28T12:10:00Z DB connection wait timed out; request returned 503
- E4 · metrics.csv · L1 · 2026-12-28T12:07:00Z database pool active=5 maximum=5 queue=120 network baseline unchanged

## Human review

This is the immutable proposal. Review decisions are stored separately.

Read-only · 0 changes applied

