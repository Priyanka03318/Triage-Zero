# Triage Zero

Triage Zero investigates data-platform alerts and hands an evidence-backed remediation proposal to an engineer. Omega runs the workflow, Gemini drafts structured analysis, and SonarQube Cloud can contribute existing read-only code findings.

## Round 2 quick start

Install Git and Node.js 22.18 or newer, then run:

```text
git clone https://github.com/Priyanka03318/Triage-Zero.git
cd Triage-Zero
npm ci
```

1. Copy `.env.example` to `.env`. Use `Copy-Item .env.example .env` in PowerShell or `cp .env.example .env` in Bash. Add your own `GEMINI_API_KEY`. The template selects `gemini-3.5-flash-lite`.
2. Run `npm start` and open [the incident inbox](http://127.0.0.1:4322). Click **Load sample alert**, then **Run investigation**. The sample is a replay and only needs Gemini credentials.
3. For a fresh alert, set a private `TRIAGE_INTAKE_TOKEN` in `.env`, restart the server, and run `npm run demo:pipeline` in a second terminal from the same folder. Start the resulting investigation from the inbox.
4. Open the causal citations and review the proposed validation and rollback. **Approve**, **Reject**, and **Send back** record a human decision against the package version. The agent applies zero changes.

SonarQube Cloud is optional. If you have a token with access to the team project, set `TRIAGE_SONAR_PROJECT=Priyanka03318_Triage-Zero` and `TRIAGE_SONAR_TOKEN` in your local `.env`, then restart. Each laptop starts with its own inbox. Import the sample to create an incident locally. Credentials and previously saved runs stay on the machine that created them.

The workspace includes **Inbox**, **Overall report**, and **Settings**. The sidebar opens dedicated dashboards for Overview, Investigation, Evidence, Timeline & dependencies, Recommendation, and Human review, with a selector for the incident and the run. Human review includes JSON, Markdown, and trace exports.

See the [Round 2 PDD](PDD-Round-2.md) and [backend handoff](docs/ROUND-2-BACKEND.md) for the architecture, API and current coverage. Run `npm run test:round2` for the Round 2 regression checks. Run `npm run evaluate:round2 -- --check-fixtures` offline to check the twelve synthetic incidents, or `npm run evaluate:round2` with Gemini configured to measure label agreement across the scenarios.

---

## Historical NightWatch-derived repair workflow

The following material documents the earlier Java repair demonstration and its SonarQube verification evidence. It is available separately through `npm run dashboard`.

> Overnight failure-path repair with checkpoint recovery, commit-bound verification, and a morning handover dashboard.

Triage Zero is an independent workspace derived from NightWatch, configured with its own package name (`triage-zero`), fresh Git history, and detached SonarQube Cloud configuration. **Omega** (`@future-agi/omega-core`) coordinates the workflow and checkpoints, **Tirion** proposes fixes, and **SonarQube Cloud** checks the exact Git commit that passed the tests.

---

## Dashboard Preview

### Morning Repair Report & Recovery Controls
Shows the frozen pause/unplug timer, **Pause shift** / **Resume shift** / **Simulate unplug** controls, reused checkpoint stages, Morning Report totals, and jump links straight to each repair card.

![Triage Zero Morning Repair Report and Recovery Controls](docs/screenshots/dashboard-overview.png)

### Full Repair Report & Cards
Displays one card per bug/item with findings, baseline assertions (`Bug reproduced`), Tirion attempts, inline diffs, passing tests, matching Sonar gate checks, and the job queue below.

![Triage Zero Full Dashboard View](docs/screenshots/dashboard-full.png)

---

## Documentation & Submission Artifacts

| Document | Contents |
| --- | --- |
| **[Design Document](docs/DESIGN.md)** | Architecture, core components, safety invariants, recovery design, and scope limits |
| **[Approval Packages](docs/APPROVAL_PACKAGES.md)** | Human-review packages for verified fixes, crash/restart proof, and rejected proposals |
| **[Reasoning & Execution Traces](docs/REASONING_TRACES.md)** | Index of saved Omega phase traces, shift queues, unplug/resume logs, and notes on raw model drafts |
| **[Usage Declaration](docs/USAGE_DECLARATION.md)** | Full disclosure of Omega, Tirion, Ollama models, AI coding assistants, test repos, and manual interventions |
| **[Model Versions, Prompts & Config](docs/MODEL_CONFIG.md)** | Exact model versions, prompts, seeds/determinism notes, masking & prompt-injection guards, and provenance |

## Key Capabilities

- **Checkpoint-backed workflow:** `discover` → `repair` → `replay` → `verify` coordinated on Omega with JSON receipts (`repair.json`) and append-only event traces (`events.ndjson`).
- **Pause, Simulate unplug & Resume:**
  - **Pause shift** stops cleanly at the next safe boundary and **freezes the elapsed timer** at `pausedAt` (and `unpluggedAt` when stopped).
  - **Simulate unplug** stops only the isolated runner mid-job while keeping the dashboard online.
  - **Resume shift** restarts from saved checkpoints without duplicating completed work, and blocks duplicate starts (`HTTP 409`) or edits to historical read-only runs (`HTTP 403`).
- **Strict commit binding:** A live repair is marked `verified` only when `candidate SHA == tested SHA == Sonar analyzed SHA` and the Sonar quality gate is `OK`.
- **Morning Repair Report:** Clear totals, jump links to each repair card, inline syntax-highlighted diffs, green verified fixes, amber expected reproductions / negative controls (`Rejected as expected`), and plain-language explanations for unresolved failures.
- **Reduced motion & accessibility:** Subtle evergreen-and-gold theme with `@media (prefers-reduced-motion: reduce)` disabling sparkle and fairy-light animations.

## Architecture

```mermaid
flowchart LR
  A["Shift Queue<br/>(night-shift.mjs)"] --> B["Omega Workflow<br/>(repair-workflow.mjs)"]
  B --> C["1. Discover<br/>Sonar Issue + Baseline Fail"]
  C --> D["2. Repair<br/>Tirion Proposal"]
  D --> E["Safety Guard<br/>Statement Validator"]
  E --> F["3. Replay<br/>Regression + Full Suite"]
  F --> G["4. Verify<br/>Sonar Gate on Exact SHA"]
  G --> H["Morning Repair Report<br/>(Dashboard & Markdown)"]
  B -. "Checkpoints" .-> I["repair.json & events.ndjson"]
  I -. "Pause / Unplug / Resume<br/>without duplicating work" .-> B
```

## Quick Start

Requires **Node 22.18+**, **Git** (and **Tirion**, **Ollama**, **Maven**, **JDK 17** for live Java/Sonar runs).

```powershell
# 1. Install dependencies
npm install

# 2. Run the full test suite (23/23 passing)
npm test

# 3. Start the Triage Zero dashboard
node scripts/dashboard.mjs triage-zero-01 4322
# Open http://127.0.0.1:4322

# 4. Run preflight checks before queueing live Maven/Sonar jobs
node scripts/preflight-demo.mjs
```

## Project Structure

| Path | Purpose |
| --- | --- |
| `src/` | Core Omega workflow, checkpointing, preflight checks, failure classifier, morning report builder, Sonar evidence validators |
| `scripts/` | Shift scheduler (`night-shift.mjs`), dashboard server (`dashboard.mjs`), rehearsal runner (`demo-rehearsal-runner.mjs`), preflight & report CLIs |
| `dashboard/` | Evergreen & gold Morning Repair Report UI (`index.html`, `style.css`, `app.js`) |
| `cases/` | Pinned Vernacular VNC, UNIGE, and Commons IO repair case fixtures |
| `tests/` | 23 unit and integration tests covering workflow guards, crash proofs, recovery controls, preflight, and report generation |
| `evidence/` | Sanitized historical run receipts, diffs, and logs (raw `runs/` stays excluded by `.gitignore`) |

## Separate Configuration

Triage Zero is intentionally detached from NightWatch's SonarQube Cloud project. Before running live scans, set your own values:
- `sonar-project.properties`: uncomment and fill `sonar.organization` and `sonar.projectKey`
- Environment variables: `SONAR_TOKEN`, `FPR_SONAR_ORG`, `FPR_SONAR_PROJECT`, `FPR_JAVA_17_HOME`, `FPR_MAVEN_CMD`, `FPR_VNC_REPO`

## Honest Notes & Disclosure

- The automated VNC repair policy currently validates one exact statement (`Thread.currentThread().interrupt();`) for the pinned `java:S2142` finding in `ClientEventHandler.stop()`. It does not claim general autonomous repair across arbitrary repositories.
- Rehearsal shifts and illustrative cards shown in the dashboard preview demonstrate recovery controls (`Pause`, `Simulate unplug`, `Resume`) and report layout; live Sonar-verified results are saved separately under `evidence/`.
- Licensed under the [MIT License](LICENSE).
