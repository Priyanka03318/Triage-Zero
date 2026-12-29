# Round 2 backend handoff

## Start locally

1. Install the lockfile dependencies with `npm ci` under Node.js 22.18 or newer.
2. Copy `.env.example` to `.env`. Set your team-owned `GEMINI_API_KEY` and an available structured-output `GEMINI_MODEL`. Set a private `TRIAGE_INTAKE_TOKEN` for the live demonstration. Neither credential belongs in frontend code.
3. Run `npm start`. The server listens on `http://127.0.0.1:4322` by default. `GET /api/health` shows configuration readiness. The key and model are exercised when a run starts. Review records are device-local for this demo.
4. In a second terminal, run `npm run demo:pipeline`. The producer loads a synthetic row, attempts a second row with a changed schema, captures the actual rejection, and posts the resulting telemetry and alert. Run the investigation from the resulting incident ID.

Set `TRIAGE_SONAR_PROJECT`, `TRIAGE_SONAR_TOKEN` and optionally `TRIAGE_SONAR_BRANCH` to enable retrieval of existing findings. The connector does one bounded read from SonarQube Cloud when applicable. Its issue lookup does not establish the analyzed commit, so those findings are supplementary and marked **revision unverified**. The workflow never starts a scan. Keep confidential incident data out of the demo until the team's Gemini data terms are verified.

## Frontend integration

Serve dashboard assets from the backend origin. All browser JSON POST requests require `X-Triage-Zero: 1` and `Content-Type: application/json`. The browser supplies the `Origin` header. The credentialed `/api/intake` route belongs to the producer and never to the dashboard.

| Interaction | Request |
|---|---|
| List the inbox | `GET /api/incidents?offset=0&limit=50` |
| Import a replay | `POST /api/incidents` with `{ alert, files: [{ name, content }] }` or `{ title, text }` |
| Start a run | `POST /api/incidents/:id/runs` with `{}`, then route to the returned `runId` |
| List runs for one incident | `GET /api/incidents/:id/runs` returns newest-first run summaries |
| Load or resume a run view | `GET /api/runs/:id`, then subscribe to `GET /api/runs/:id/events` with EventSource |
| Retrieve a citation | `GET /api/runs/:id/evidence/E1` |
| Check current package freshness | `GET /api/runs/:id/freshness` |
| Establish a local reviewer session | `POST /api/review-session`, then let the browser send the HttpOnly same-origin cookie |
| Record a decision | `POST /api/runs/:id/decision` with `{ decision, reviewer, note, packageVersion, fingerprint }` |
| Follow up on Send back | Explicitly start a new run with `{ parentRunId }`. The original run stays closed. |
| Download | `GET /api/runs/:id/exports/package.json`, `/package.md`, or `/trace.jsonl` |
| Show overall report | `GET /api/report` returns counts and measured usage. Optional filters are `sourceMode`, `from` and `to`. |

Run state is `queued`, `running`, `awaiting_review`, `decided` or `failed`. Use `review.eligible` for the Approve control. The separate `review.reviewState` is `unavailable`, `pending`, `approved`, `rejected` or `sent_back`. Use `review.freshness` for stale status. Reject and Send back require a note. Refetch the run after a conflict and on `package_ready` or `decision_recorded`. The live stream uses default message events, a numeric SSE ID and a JSON event envelope. The JSON and Markdown exports describe the immutable package. The review API and journal record decisions separately.

## Verification and scope

`npm run test:round2` covers the real Omega stages through an injected model double, approval and live-source revisions, evidence rejection, usage and exports, and provider request contracts. `npm test` also runs the prior suites. A passing injected-model test is not a Gemini accuracy benchmark.

The live demo currently consumes telemetry submitted by the producer as a snapshot. Freshness updates when an authenticated producer republishes that alert with updated observations. It does not poll an external GCP or warehouse service. Folder-style evidence can be imported as named text files via the API. The common tools handle records across the failure taxonomy, but diagnosis accuracy across all classes has not been benchmarked against Gemini. Cross-run context reuse and production reviewer authentication remain future work.

Historical repair scripts remain in the repository for provenance. Neither `npm start` nor its API imports them. The Round 2 dashboard is served from `dashboard/round2/`. The earlier dashboard has its own launch command.
