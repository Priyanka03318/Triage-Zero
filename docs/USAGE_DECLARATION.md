# Triage Zero — Usage & Tooling Declaration

## 1. Runtime Agents, Models & Platforms

| Tool / Service | Role in Triage Zero |
| --- | --- |
| **Omega (`@future-agi/omega-core` 1.8.3)** | Coordinates the sequential 4-step workflow (`discover` → `repair` → `replay` → `verify`), tool registration, and run IDs. |
| **Tirion CLI (`0.4.0.980+ed94bc524628`)** | Invoked in offline ask mode (`--deny-tool *`, `--reasoning-effort off`) to propose candidate repair statements. |
| **Ollama (local)** | Served local quantized models used during development and repair runs (including `qwen3:0.6b`, `qwen3:4b`, `qwen3.5:2b`, `failure-path-tirion:qwen3`, `failure-path-tirion:2b`). |
| **SonarQube Cloud** | Provided live static analysis (`java:S2142`) and commit-bound Quality Gate verification during the original NightWatch verification runs. Triage Zero is detached from NightWatch's Sonar project key. |
| **Node.js (22.18+), Git, Maven, JDK 17/21** | Local execution, isolated checkouts, test replay, and coverage reporting (`node --test --experimental-test-coverage`). |

## 2. AI Coding Assistants Used During Development

- AI coding assistants were used to help scaffold scripts, refine the Morning Repair Report dashboard, write unit/integration tests, sanitize exported evidence, fix SonarCloud findings, and draft documentation.
- All code changes were verified locally via `npm test` (**23/23 passing**) and checked visually/functionally on the running dashboard before committing.

## 3. External Repositories & Test Fixtures

| Fixture | Purpose |
| --- | --- |
| **Vernacular VNC** (`shinyhut/vernacular-vnc`, pinned upstream commit `50a812c00aaab6f91923b93b0c6802206d5023f2`) | Controlled Java 17 target for reproducing and verifying the `java:S2142` lost-interrupt bug in `ClientEventHandler.stop()`. |
| **UNIGE fixture** | Separate Java 21 regression fixture retained under `cases/unige/` (no active Sonar `java:S1166` finding in its current scan). |
| **Apache Commons IO** | Optional experimental case scaffold under `cases/commons-io/`. |

## 4. Manual Interventions Disclosed

1. **Inline-code parser fix (`858ec223`):** During crash/restart verification, Tirion returned the right Java statement wrapped in Markdown inline backticks. `src/candidate-statement.mjs` was updated manually before the second resume completed successfully.
2. **JDK version separation:** `overnight-01` recorded 3 UNIGE `setup_error` outcomes because Maven ran on JDK 17 instead of JDK 21. Explicit `FPR_JAVA_17_HOME` / `FPR_JAVA_21_HOME` runtime selection was added in `src/java-runtime.mjs`.
3. **Human secrets handling:** Live Sonar scans require a user-provided `SONAR_TOKEN` in the local shell environment. No tokens, credentials, or `.env` files are stored in this repository.
4. **UI preview & rehearsal data:** Rehearsal shifts (`v2-rehearsal-01`, `triage-zero-01`) demonstrate pause/unplug/resume controls and report layout; live Sonar-verified results are clearly distinguished under `evidence/`.
