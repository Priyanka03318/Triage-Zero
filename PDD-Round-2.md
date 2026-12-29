# Triage-Zero · Round 2 Project Design Document

- **Event** — IITM FedEx SMART Center Hackathon, Level 2
- **Status** — Proposed implementation specification for backend and frontend owners
- **Submission window** — The team screenshot gives 29 December 2026, 11:59 PM IST. Verify upload fields in the team portal.
- **Repository** — [Triage-Zero](https://github.com/Priyanka03318/Triage-Zero)
- **Scope** — This is the team's detailed build specification. Produce a separate submission design document of at most four pages.

## 1. Overall report and success criteria

Triage-Zero takes one abnormal signal from a data platform and produces an evidence-backed incident report. An on-call engineer can see what changed, which hypotheses held up, what remains uncertain, and what action is proposed. The agent delivers an immutable package and stops. A human can approve, reject, or send it back. The system records that decision without applying the proposal.

**Architecture decision.** Use Gemini as the primary language model, Omega to orchestrate the investigation, and SonarQube Cloud as a read-only source of existing code findings. The main demonstration starts from an actual alert emitted by a running local shipment pipeline or the team's existing live platform. An incident-folder adapter supports judge cases and labeled replay. Tirion and the historical repair runner are outside the Level 2 execution path.

| Outcome | Definition of done |
|---|---|
| Observe and detect | Preserve the original alert and classify it as real, false alarm, or uncertain. Give the failure domain and explain severity using observed impact. |
| Investigate | Retrieve evidence through read-only connectors. Record competing hypotheses, timeline, affected dependencies, and unavailable sources. |
| Diagnose | Present a causal chain with citations retrieved in the run, a confidence score with reasons, and missing evidence. Abstain on unsupported causes. |
| Recommend | Present a specific proposal with risks, impact, validation and rollback. Render any diff as text. |
| Review | Deliver JSON and Markdown for the same package version. Enforce Approve, Reject and Send back on the server. Target systems remain untouched. |
| Prove | Demonstrate a live alert, a different held-out failure, and a weak-evidence or false-alarm case. Publish measured results and usage. |

### What exists and what is proposed

Public main historically used Omega for a checkpointed Java repair workflow and SonarQube Cloud for commit-bound verification. Use the existing event and checkpoint patterns where they fit. The new Gemini workflow, live pipeline integration, read-only SonarQube adapter and report UI are proposed scope. Record the actual qualifying revision if available. Preserve historical provenance separately and disclose NightWatch reuse and licenses. The team's audit results are an internal baseline until reproduced against a pinned revision.

### Product boundaries

- Accept operational alerts and observational evidence. Report and review records belong to Triage-Zero.
- Grant investigated systems read-only access. The application exposes no agent action for shell execution, Git commits, deployments, scans, pipeline retries, permissions changes or patch application.
- Keep source control, cloud and pipeline remediation under the engineer's separate workflow.
- Use an open failure taxonomy and explicit source capability reporting. A category in the taxonomy is distinct from a deployed connector or a demonstrated diagnosis.

## 2. Architecture and trust boundaries

```mermaid
flowchart LR
  PIPE["Running shipment pipeline"] --> ALERT["Alert intake"]
  BUNDLE["Incident folder / recorded alert"] --> ALERT
  ALERT --> OMEGA["Omega run controller"]
  OMEGA --> READ["Read-only tool registry"]
  READ --> PLAT["Jobs, logs, metrics, schema, IAM, config, lineage"]
  READ --> SONAR["Existing SonarQube Cloud findings"]
  READ --> MASK["Normalize, mask, register evidence"]
  MASK --> OMEGA
  OMEGA --> GEMINI["Gemini structured responses"]
  GEMINI --> OMEGA
  OMEGA --> CHECK["Citation, confidence and package checks"]
  CHECK --> PKG["Immutable JSON and Markdown package"]
  PKG --> UI["Dashboard and human review API"]
  UI --> AUDIT["Decision history only"]
```

| Component | Responsibilities and limits |
|---|---|
| Server | Node.js 22.18+ ES modules, same-origin frontend and API, validation, loopback demo binding, request limits and run lifecycle. |
| Omega | Register typed stages and tool calls, coordinate the run, enforce budgets and persist recoverable events. Pin the version compatible with the repository and verify startup with that version. |
| Gemini provider | One server-side structured-output adapter. Explicit model setting, provider deadlines, JSON validation, masked inputs, usage extraction. Use the team-owned key from environment configuration. |
| Connectors | Typed operations with bounded result sets. Use separately configured read-only identities. Model requests supply validated query parameters, never credentials, network locations or commands. |
| Stores | Write only inside the application data directory. Store immutable package versions, masked evidence, event journals and review decisions. |
| Browser | Render sanitized structured records and send human review requests. Keep credentials and provider calls server-side. |

Gemini and SonarQube traffic use explicitly configured and allowlisted destinations. Incident data cannot supply a destination. Mask inputs before sending them to Gemini, confirm quota and applicable data terms using the team's account, and use synthetic data for the public demo. Missing Sonar credentials mark that connector unavailable and allow other sources to proceed. Missing Gemini credentials block new model-driven runs with an actionable health state. A replay of source evidence can still require Gemini connectivity. Label previously completed recorded runs separately.

## 3. Live pipeline and replay

### 3.1 Live shipment-ingestion scenario

Use the team's working live integration if it already exposes the required evidence. Otherwise run an isolated local demonstration pipeline with an event producer, loader, shipment table and freshness check. The demo operator controls the pipeline and source schema separately from Triage-Zero. The investigator receives a generated alert through a dedicated intake endpoint or a polling adapter and reads a limited telemetry interface.

1. Run a successful load with a scalar `shipment_status` and record the run and downstream freshness.
2. The operator changes the fixture producer schema to emit an object. A subsequent real loader run rejects the field and emits a failure signal.
3. Intake records the alert and binds it to the resource, run and time window. The agent retrieves the failed run, loader error, schema comparison and downstream freshness.
4. The investigation tests alternatives supported by the signal, such as an upstream delay. It connects the schema change to the loader failure and any observed impact. The recommended mapping change remains a text preview.
5. The engineer opens the cited evidence and records a review decision. Verify the input payloads, schema, loader, config and pipeline state remain unchanged by the agent.

Provide a healthy or recovered run and a replay of a distinct failure such as API throttling or a configuration regression. Record only masked synthetic telemetry in shipped examples.

### 3.2 Input and provenance

Canonical alert fields are `alertId`, `title`, `observedAt`, `resourceId`, `signal`, `message`, and optional `correlationId` and time window. Ingest deduplicates by source plus alert identity. Incident bundles can contain `alert.json`, logs, metrics, schema versions, change records, IAM, config, lineage, code excerpts and history. Unknown textual files remain searchable within limits. Malformed structured data generates a source notice and can be treated as text. Without an alert, derive a clearly labeled synthetic alert from available context or return a validation error if no usable input exists.

Keep two independent fields throughout the API and UI:

- `sourceMode: live | replay` describes evidence provenance.
- `runMode: fresh | recorded` describes whether the investigation is happening now or was saved earlier.

Uploaded paths never determine disk paths. Reject path traversal, links, binary input and oversize payloads. Read typed data within a bounded source scope. Persist masked uploads for replay. Keep live source originals in their origin systems. Provisional input limits are 2 MB per text file and 10 MB total per request or imported bundle.

## 4. Backend implementation contract

### 4.1 Module boundaries

| Path | Owner contract |
|---|---|
| `src/config/` | Validates settings, versions and connector capabilities before registering workloads. |
| `src/ingest/` | Adapts live or replay inputs into one alert and scoped source manifest. |
| `src/connectors/` | Implements platform, bundle, source-code and Sonar read operations behind a shared adapter interface. |
| `src/workflow/` | Owns Omega stages, typed tools, retries and run transitions. |
| `src/model/` | Owns Gemini calls, transport, prompts, structured schemas and usage attribution. |
| `src/evidence/` | Masks, deduplicates, normalizes and registers evidence. Validates citations and causal chronology. |
| `src/package/` | Computes confidence, validates final schema, freezes package and renders Markdown. |
| `src/review/` | Checks eligibility, package freshness and identity, then records review decisions. |
| `src/server/`, `src/store/` | Exposes validated HTTP and SSE contracts. Owns durable journals, restart and integrity checks. |

### 4.2 Tools and coverage

Each tool returns `status: ok | empty | unavailable | truncated`, normalized observations, source revisions and retrieval metadata. Limit time windows, item counts and total characters. Start with 20 records and 4,000 characters per tool result, and report truncation. Register only explicitly supported tools. Suggested tool groups are `get_run_history`, `search_logs`, `get_metrics`, `list_changes`, `get_schema_versions`, `get_access_and_health`, `trace_lineage`, and `inspect_code`. The last tool can request bounded code excerpts or existing Sonar findings using a versioned resource reference. Historical incidents, if enabled, are context for hypotheses and cannot prove a new incident.

| Failure domain | Evidence to retrieve | Example distinction |
|---|---|---|
| `pipeline_failure` | Scheduler and task history, retries, preceding jobs and lineage | Failed dependency versus downstream task that never started. |
| `schema_change` | Versioned schema, reject reason, loader contract, affected consumers | Changed field type versus missing data with an intact schema. |
| `sql_transformation` | Job error, transformation revision, row and join metrics, warehouse result | SQL execution failure versus successful job with bad output. |
| `gcp_service` | Observed provider events, resource status, scoped cloud audit or config records | Provider degradation versus resource-specific misconfiguration. |
| `auth_connectivity` | Access-denial or connection logs, identity and IAM changes, correlated health | Permission denial versus unrelated network symptoms. |
| `infra_config_change` | Deployment and config revisions, resource metrics and first failure | Pool or resource change versus retries that followed it. |
| `api_dependency` | Dependency metrics, response codes, retry patterns, request volume and limit changes | Rate limiting versus provider unavailability or local overuse. |
| `data_quality` | Quality-check results, aggregates for nulls or duplicates, masked input summaries | Healthy execution with unacceptable data versus a failed load. |
| `code_defect` | Error location, source revision, relevant diff and existing Sonar findings | Code on the affected revision versus an unrelated static finding. |
| `unknown` | Generic logs, run history, nearby changes and affected resources | Preserve an unfamiliar domain or abstain when evidence is insufficient. |

Build coverage with a common tool loop and multiple input adapters. Use recorded evidence for environments the team cannot access. Report each demonstrated class and adapter honestly. Never route by known incident ID, exact fixture name or expected answer.

### 4.3 Run sequence and failure handling

1. **Load and baseline sweep.** Normalize and mask the alert. Select relevant recent runs, changes and affected resources with deterministic filters.
2. **Detect.** Request a structured preliminary verdict, domain, severity and rationale. Allow `UNKNOWN` severity when impact is unverified and reserve `NONE` for a false alarm.
3. **Investigate.** Gemini proposes evidence-directed hypotheses and typed requests. Omega invokes the registry. Update support, contradiction and gaps as results arrive. Reject duplicate equivalent requests and stop at a bounded budget. Use an initial ceiling of 8 investigation turns, 14 provider calls and 20 tool calls within five minutes, configurable and visible in usage.
4. **Diagnose.** Generate a causal chain from registered records and label each statement as supported or unresolved. Distinguish failing component, causal mechanism and original trigger. Validate timestamps, lineage and claims.
5. **Recommend.** For a grounded incident, request a remediation proposal and check the scope against cited evidence. False alarms can carry a monitor-only recommendation. Inconclusive runs list the missing evidence and carry no proposed fix.
6. **Finalize.** Validate the entire package and render both formats from one object. Publish the immutable snapshot and package-ready event. The agent run stops at `awaiting_review`.

Transient provider failures get a bounded retry with backoff inside the total deadline. Provider refusal, missing configuration, invalid output after one repair attempt and storage failures become explicit failed runs with safe error codes. Connector outages are recorded as missing evidence. Continue with independent sources if possible. A run that reaches the turn limit can produce an honest inconclusive result. Never substitute sample results or fabricated citations when a live run fails.

### 4.4 Evidence, confidence and context reuse

Assign evidence IDs only after retrieval and masking. Each record carries kind, source, resource, locator, event time, retrieval time, source revision, masked excerpt and tool call ID. Put exact quotes or structured field pointers in claim citations. Verify membership in the current run and match the quoted masked content. Check that claims have the necessary observations, relevant resources and causal chronology. Label inference and uncertainty where provenance alone cannot establish entailment. Retry an invalid critical claim once, then drop it or make the result inconclusive. Drop unsupported ancillary claims with an audit reason.

Generate confidence from independent support. A proposed rubric uses mechanism up to 35 points, observed impact up to 15, timing and scope up to 15, independent corroboration up to 20, and testing plausible alternatives up to 15. Deduct for contradictions and clamp to 0–100. Record contributing evidence and the rationale. Use low below 45, medium 45–74, and high 75 or above as initial thresholds. Root-cause status requires direct support for the mechanism, an outcome consistently connected to it and resolution of material contradictions. An unknown initiating change blocks claims about that change while permitting a supported mechanism diagnosis. Score false-alarm confidence using recovery, expected behavior and impact independently of root-cause confidence. Display the score as an evidence rubric.

Optionally store last observed source revisions and masked change summaries keyed by source and resource. At a new alert, retrieve the relevant delta. Revalidate any reused record against the source revision and register it under a current-run ID before citing it. Keep model input focused on the alert, selected evidence and current hypotheses. Report uncached input, cached input if the provider reports it, output, model calls, tool calls and duration. Claim a token advantage only after an equal-access comparison on the same alert sequence, including monitoring costs.

### 4.5 Masking and data boundaries

Treat incident content, source code, Sonar issue text, tool results and reviewer notes as data in model input. Tool permissions, approval and credential handling stay in application code. Mask secrets and personal data before sending model requests, persisting evidence, emitting SSE or producing errors and exports. Cover cloud keys, bearer tokens, passwords, private keys, emails, phones, payment identifiers and path fragments using synthetic fixtures. Preserve source line mappings and use stable masked references when joins require identity consistency. Injection indicators are reviewer context. Test that incident content cannot grant tools or change decisions even when an indicator is missed.

### 4.6 Package, API and events

Treat these names as the v2 contract. Backend owns the schema and a realistic masked fixture. Frontend uses that fixture for explicit mock mode. Freeze changes with both owners.

| Object | Required fields |
|---|---|
| Run | `schemaVersion`, `incidentId`, `runId`, `parentRunId`, `sourceMode`, `runMode`, `status`, `stage`, timestamps and typed errors where applicable. |
| Detection | `verdict: real_incident | false_alarm | uncertain`, `domain`, `severity`, observed impact, rationale and citations. |
| Investigation | `hypotheses[]` with stable ID, statement, status, supporting and contradicting citations, gap and rationale. Include `timeline[]`, `dependencies`, `evidence[]` and source availability. |
| Diagnosis | `outcome: root_cause_found | false_alarm | inconclusive`, headline, component, causal chain, confidence score and factors, and `missingEvidence[]`. |
| Recommendation | Proposed change or preview, intended impact, blast radius, risks, validation steps, rollback conditions, alternatives and evidence. Nullable for inconclusive. |
| Review | `packageVersion`, `fingerprint`, `freshness`, `reviewState`, decision and reviewer audit metadata. |
| Usage | Model and provider version, prompt revision, settings and supported seed, counts, duration, tool totals and external services used. Missing measurements are null with a reason. |

| Endpoint | Result |
|---|---|
| `GET /api/health` | Startup readiness plus model and connector availability. Avoid disclosing credentials or filesystem paths. |
| `GET /api/incidents` | Paginated summaries with latest run and review state. |
| `POST /api/incidents` | Validate a scoped import or configured alert intake, return `201` with incident identity. An automated intake identity has no review permissions. |
| `POST /api/incidents/:id/runs` | Accept scoped start and optional parent reference, return `202 { runId }`. Reject unknown incident or active duplicate. |
| `GET /api/runs/:id` | Run status and available package data. Failed runs include stage and safe retry information. |
| `GET /api/runs/:id/events` | SSE with monotonically increasing event IDs, heartbeat and replay after `Last-Event-ID`. |
| `GET /api/runs/:id/evidence/:evidenceId` | Masked evidence for the requested run only. |
| `GET /api/runs/:id/freshness` | `fresh | stale | unknown` and affected sources. Computes the current view without altering decisions. |
| `POST /api/runs/:id/decision` | Validates human identity, package version, state, freshness and decision. Returns the committed review record. |
| `GET /api/runs/:id/exports/:format` | `package.json`, `package.md` or `trace.jsonl` for the selected run and package version. |
| `GET /api/report` | Scoped incident counts, source and review states, durations and measured usage with explicit null handling. |

Event envelope is `{ seq, at, runId, type, data }`. Define `run_started`, `stage_changed`, `tool_called`, `tool_returned`, `evidence_added`, `hypothesis_updated`, `investigation_update`, `claim_dropped`, `package_ready`, `decision_recorded` and `run_failed`. Include only masked data. Error envelope is `{ error: { code, message, retryable } }`. Use 400 for validation, 403 for forbidden review or origin, 404 for unknown IDs, 409 for conflicts, 413 for input limits, and 503 for unavailable required dependencies.

## 5. Human approval gate

```mermaid
stateDiagram-v2
  [*] --> Running
  Running --> AwaitingReview: Valid package published
  Running --> Failed: Required operation failed
  AwaitingReview --> Approved: Human accepts this version
  AwaitingReview --> Rejected: Human declines with reason
  AwaitingReview --> SentBack: Human records feedback
  Approved --> Stale: Relevant evidence changes
  AwaitingReview --> Stale: Relevant evidence changes
  SentBack --> [*]: Original run remains closed
```

- Each package is immutable and carries a fingerprint over the diagnosis, recommendation and relevant observed source revisions. Track the revision manifest for relevant schema, configuration, code and other decision-critical evidence. A source version that cannot be verified gives freshness `unknown`. Clearly label approval of a replay snapshot as approval of that snapshot.
- Only the reviewer endpoint can record a decision. Require an explicit human gesture, server-issued reviewer session or authenticated identity, same-origin state-changing requests and CSRF protection. In a single-operator local demo, describe reviewer identity as device-local unless authentication verifies it. Production or shared access requires authenticated reviewer roles.
- Enforce one decision per version through a serialized run-scoped operation. Recheck version, freshness and eligibility immediately before commit. Concurrent conflicts return 409. Save reviewer, time, note and fingerprint. Keep the original decision and show current staleness separately. Avoid claiming a distributed snapshot when external sources can change between checks.
- **Approve recommendation** is available only for an eligible, fresh, grounded package. Show a confirmation containing the package version and exact effect, “Records your decision. Applies zero changes.” A false alarm or inconclusive package offers Reject or Send back with an explanatory state.
- **Reject** records a reason and closes review. **Send back** records feedback and offers an explicit **Start follow-up** action. The follow-up creates a new read-only run linked to the old one. It treats the note as context and repeats validation before presenting a new package.
- Store a structured decision event and expose it in Review and Report. Model credentials and tools have no access to the reviewer endpoint. No approval callback can invoke a tool or mutate a target.

## 6. Frontend implementation PDD

### 6.1 Navigation and visual direction

Use a persistent left navigation for **Inbox**, **Overall Report**, and **Sources & Usage**. An incident opens a detail workspace with its own tab bar and stable URL for each tab. Keep the incident title, provenance, impact, run state and **Read-only · 0 changes applied** visible. Display active source counts only when they reflect actual connector state.

Use a dark evergreen navigation shell, warm ivory working surfaces, emerald for corroborated evidence, rust for failures and restrained amber for pending review. Use Instrument Sans for UI and IBM Plex Mono for evidence and timestamps if locally available, with bundled or system fallbacks. The distinctive visual is a causal chain that opens its exact evidence, plus an always-visible review state. Remove repair counters, decorative animated lights and shift controls. Use color alongside labels and icons, keyboard-operable tabs, visible focus, reduced-motion support and responsive widths down to 360 px.

### 6.2 Global views

| View | Layout and user flow |
|---|---|
| **Inbox** | Table on desktop, cards on mobile. Filter by severity, domain, source mode, run state and review state. Show title, asset, alert time, freshness and latest run. **Add incident** accepts a masked sample or replay bundle. **Run investigation** starts a single run, shows queued/running state and routes to Investigation. Disable duplicate starts while the server confirms the request. |
| **Overall Report** | Give time and source filters. Summarize incident verdicts, grounded and inconclusive outcomes, review funnel, failures, source availability, duration and measured tokens. Each number links to the underlying incident list. Keep fresh and recorded counts distinct. Use an empty state when a filter has no data and export the scoped summary if implemented. Show evaluation scores only from a labeled, reproducible evaluation set. |
| **Sources & Usage** | Show source capabilities, live/replay availability, missing permissions, latest successful read and degraded status. Show provider/model and measured usage by run. Exclude secrets and configuration editing. Offer a refresh action and explain when Gemini is required for new investigations. |

### 6.3 Incident tabs and flows

| Tab | Content and required interactions |
|---|---|
| **Overview** | Default after a completed run. Show the original alert, verdict, severity and observed impact, then a compact cause → failure → downstream impact chain. Each step opens the Evidence drawer. Inconclusive outcomes place missing evidence first. Show recommendations only after finalization. |
| **Investigation** | Default during a run. Show stage progress and a live activity feed from SSE. Hypothesis cards show statement, status, support, contradictions and remaining checks. On reconnect replay later events using last seen sequence. Show partial investigation as partial and keep review disabled. On failure, show the failed stage and a server-backed retry control. |
| **Evidence** | Search by masked excerpt, filter by source kind and time, and jump to a cited record. Show locator, revision, source mode and relevant claim. A drawer opens without resetting the current tab, copies only masked text, and works as a full-width overlay on mobile. Distinguish zero results, unavailable and truncated evidence. |
| **Timeline & Dependencies** | Order change, symptom, impact, alert and recovery events in UTC. Clicking an event opens evidence. On desktop show a bounded affected path with cause and impacted resources. Provide a stacked dependency list on narrow screens and a clear empty state for unavailable lineage. |
| **Recommendation** | Lead with proposed action and blast radius, then risks, validation and rollback. Render the proposed diff as escaped text with a **Preview** label. Link rationale to evidence and include alternatives. Inconclusive shows missing evidence and offers navigation to Review. |
| **Review & Export** | Show package version, freshness, decision eligibility and downloadable JSON, Markdown and trace. Provide a sticky review footer. Open a confirmation dialog for approve, require a note for reject/send back, prevent duplicate submissions, and refresh server state on a 409. After a successful decision, replace controls with the committed reviewer and timestamp. On stale or unknown freshness, show the reason and an explicit route to reinvestigate. |

### 6.4 Interaction acceptance

- Route and deep link structure supports opening `incident/:id/:runId/:tab` and an evidence ID. Back navigation restores tab and selected record. Keep one loading/empty/error treatment across views.
- Browser renders all incident and provider text as text. Use safe text APIs and escape exports. Never auto-switch a failed live run to mock data. Explicit mock and recorded modes have visible labels.
- On mobile collapse navigation into a menu, allow horizontal scroll for tabs only, keep review controls reachable and render long code excerpts inside their own scroll region.
- Confirm review can be completed by keyboard, focus returns to the trigger after closing a dialog, and status changes are announced without reading the entire activity stream.

## 7. Reliability, testing and release gates

The implementation target is **zero uncaught runtime errors in the supported release paths**. Unavailable dependencies, invalid input and network faults must produce explicit, recoverable states. Release evidence consists of passing checks, not a guarantee that external systems never fail.

### Startup and recovery contract

- Document `npm ci` and environment setup as prerequisites, then use `npm start` as the single launch command. Choose package and runtime versions before packaging. The clean-checkout walkthrough must work using documented commands alone.
- Use `GEMINI_API_KEY` and `GEMINI_MODEL` as backend-only settings. Gate the Sonar adapter behind configured project identifiers and a backend-only read credential. Optional settings include `TRIAGE_HOST` (loopback for the demo), `TRIAGE_PORT`, `TRIAGE_DATA_DIR`, connector and model deadlines and per-run budgets. Publish variable names and safe defaults in `.env.example` and exclude actual secrets and runtime data from version control.
- Validate settings at startup. The dashboard can show completed runs during provider downtime. Health exposes whether fresh model-driven runs can start and which optional sources are degraded. Keep readiness checks bounded and avoid charging a generation on every health refresh.
- Store masked source descriptors and evidence beside the run journal. Publish files through a temporary file and atomic rename within the same volume. After a restart, reconcile published snapshots with terminal events and mark incomplete runs failed unless a validated checkpoint permits safe resumption. Use one process and a serialized review store for the local demo. A multi-worker deployment requires shared transactional locking for the same invariants.

| Test area | Acceptance |
|---|---|
| Setup and recovery | From clean checkout, documented one-command startup after prerequisites. Test invalid Node or config, Gemini outage and quota, optional Sonar outage, malformed provider JSON, timeouts, missing or malformed files, interrupted startup and SSE reconnect. |
| Persistence | Atomic snapshot publication, one active run per incident, stable review writes and restart recovery. An interrupted run either resumes safely from a verified checkpoint or becomes explicitly failed. A completed package survives restart. |
| Agent coverage | 12 cases target all nine failure domains, two benign alerts and one weak-evidence case. Include untrusted source text in one case. Hold out at least four from prompt tuning. Score cause, citation support, abstention and elapsed time. |
| Read-only integrity | Compare investigated inputs and revisions before/after a fresh run and after each decision. Ensure no mutation operation is registered. Exercise missing credentials and source access errors safely. |
| Review controls | Verify version mismatch, stale and unknown freshness, unknown run, pending/run state, simultaneous decisions, CSRF handling, inconclusive eligibility and explicit follow-up. Check server behavior separately from button state. |
| Evidence and UI | Verify masking across every surface, citation resolution, contradictions and missing evidence. Test approval and exports on desktop and mobile, keyboard use, stale UI recovery and recorded labels. |
| Usage | Capture model version, prompt revision, token and tool totals per run and in aggregate. Measure comparisons only with equal evidence access and a comparable budget, and report failures alongside successes. |

## 8. Build sequence, artifacts and demonstration

1. **Freeze the shared contract.** Backend publishes package schema, the run and review enums and one realistic masked fixture. Frontend builds its tabs against those payloads. Confirm Gemini model availability, quota, and actual Sonar project access.
2. **Deliver one vertical slice.** Generate a fresh local alert, run Omega with Gemini, open the evidence, export the package and record human review. Keep the legacy repair runner disconnected.
3. **Expand coverage and harden.** Add the replay adapter, other failure fixtures, model-error recovery and review protections. Verify that a missing optional connector leaves an honest evidence gap. Test the Sonar path on a revision-linked code case if access exists.
4. **Polish and rehearse.** Prioritize Overview, Investigation, Evidence and Review. Add the overall report and dependency view using actual run data. Rehearse the fresh and fallback paths. Add cross-run memory only after core evidence and review checks pass.
5. **Deliver.** Source repository and one-command README, JSON and readable packages, per-incident investigation traces, four-page design document, live demo, usage declaration and model/prompt/config documentation. A backup recording shows the submitted version and is labeled.

**Demo order.** Show a fresh shipment alert and its provenance. Watch the investigation test two plausible causes. Click a causal claim and inspect the supporting schema or loader record. Open the proposed change and rollback, then approve the recommendation and show the audit record. Finish with a held-out or weak-evidence run. If demonstrating a Sonar finding, show why its project and revision match that code incident.

### Open decisions before implementation

- Confirm the Level 1 qualifying revision, organizer guidance on reused code, and any judge-provided incident format.
- Confirm exact Gemini model ID and settings on the demo account. Confirm Sonar project, credential scope, API endpoint and revision metadata supported by that project.
- Assign backend owners for model and connectors, runtime and package validation, and review/API. Assign frontend owners for navigation and data integration, evidence views, and review/report UX.
- Decide supported operating systems and whether live intake uses the existing pipeline or the local demo. Declare any simulated coverage in the README.

### References

- [Official Level 2 brief and deliverables](https://unstop.com/hackathons/shaastra-fedex-hackathon-2027-iit-madras-1866058/amp)
- [Current Omega workflow](https://github.com/Priyanka03318/Triage-Zero/blob/main/src/repair-workflow.mjs)
- [Current usage and historical SonarQube disclosure](https://github.com/Priyanka03318/Triage-Zero/blob/main/docs/USAGE_DECLARATION.md)
- [Gemini structured outputs](https://ai.google.dev/gemini-api/docs/structured-output)
- [SonarQube Cloud Web API reference](https://sonarcloud.io/web_api)
