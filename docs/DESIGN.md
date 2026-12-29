# Triage Zero Round 2 design

## Purpose

Triage Zero investigates data-platform alerts and prepares an evidence-backed package for an engineer to review. The agent can collect observations and suggest changes. A human review records a decision against a specific package and applies zero changes.

## Components

| Component | Responsibility |
| --- | --- |
| Node.js backend and dashboard | Receive demo alerts or replay files, show evidence and run progress, and record decisions locally. |
| Omega 1.8.3 | Execute the Observe, Investigate, Diagnose, and Recommend phases with bounded evidence tools. |
| Gemini Developer API | Generate structured detection, rival hypotheses, diagnosis, and an optional recommendation. The backend checks the schema and verifies exact evidence excerpts. |
| Optional SonarQube Cloud connector | Read existing findings when the investigation requests relevant code evidence. Results are supplementary and their source revision is unverified. |

## From alert to decision

1. The shipment demo posts an authenticated alert and telemetry after its loader rejects a synthetic event. Replay imports use text or named files. The inbox identifies provenance.
2. The backend masks supplied material and classifies it by source. Log retrieval ranks matching terms, errors, warnings, and proximity to the alert. Common timestamp formats normalize to UTC. JSON array items retain distinct locators and timestamps.
3. Gemini receives masked, bounded excerpts. Omega logs the tools used and the model calls. The backend verifies citations, requires independent operational sources for a root cause, and downgrades unsupported conclusions to inconclusive. Upstream throttling can pause and retry within the run budget.
4. A supported root cause may receive a remediation preview with impact, risks, validation, alternatives, and rollback. Evidence-backed false alarms can be confirmed without remediation. A reviewer can reject or send back any fresh package. A source revision change blocks decisions on the stale package.

## State and boundaries

Run journals record evidence, hypothesis updates, failures, and decisions. The immutable package has a fingerprint tied to the incident revision. The reviewer name and session are device-local. A restart marks an interrupted run as failed so the operator can start another investigation. The runtime uses a loopback-only server, scoped inputs, and read-only investigated-system access.

The live demo represents a producer-submitted telemetry snapshot. Production authentication and continuous source polling are outside this demo. The confidence score is an evidence rubric. The twelve synthetic replays measure label agreement, and package quality requires human review.

See [model configuration](MODEL_CONFIG.md), [approval packages](APPROVAL_PACKAGES.md), and [trace format](REASONING_TRACES.md).
