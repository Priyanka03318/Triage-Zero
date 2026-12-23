# Triage Zero — Design Document

## 1. Purpose & Problem Statement

Overnight CI failures and reliability findings are frequently discovered in the morning without reproducible context, verified fixes, or confidence that a proposed patch was actually tested on the same commit it was scanned against. **Triage Zero** addresses this by executing failure-path investigation and repair as a **checkpointed, commit-bound overnight workflow** that leaves a human-reviewable **Morning Repair Report**.

## 2. System Architecture

```mermaid
flowchart TD
  Q["Shift Scheduler<br/>(scripts/night-shift.mjs)"] --> W["Omega Workflow Runner<br/>(src/repair-workflow.mjs)"]
  W --> D["1. Discover<br/>Sonar Issue + Baseline Failure"]
  D --> R["2. Repair<br/>Tirion Proposal (up to 3)"]
  R --> G["Statement Safety Guard<br/>(src/candidate-statement.mjs)"]
  G --> P["3. Replay<br/>Regression + Full Test Suite"]
  P --> V["4. Verify<br/>Sonar Gate on Exact Tested SHA"]
  V --> M["Morning Report & Dashboard<br/>(dashboard/ + scripts/dashboard.mjs)"]
  W -. "Atomic Receipts" .-> C["repair.json & events.ndjson"]
  C -. "Checkpoint Reuse" .-> W
```

## 3. Core Components

| Component | Path | Responsibility |
| --- | --- | --- |
| **Workflow Engine** | `src/repair-workflow.mjs` | Runs the 4 sequential Omega tool steps (`discover`, `repair`, `replay`, `verify`) with checkpoint persistence and `phase_reused` resume. |
| **Checkpointing** | `src/checkpoint.mjs` | Appends structured NDJSON event traces (`events.ndjson`) and atomically saves JSON receipts (`repair.json`). |
| **Safety Validator** | `src/candidate-statement.mjs` | Extracts a single Java statement from Tirion responses (including fenced/inline code) and blocks multi-statement or malformed edits. |
| **Sonar Evidence Guard** | `src/sonar-evidence.mjs` | Verifies Sonar task ID, project key, `OK` quality gate, and exact commit binding (`candidate SHA == tested SHA == Sonar SHA`). |
| **Failure Classifier** | `src/failure-investigation.mjs` | Distinguishes `setup_error` (e.g., JDK mismatch), `assertion_failed` (reproduced bug), and `passed` outcomes. |
| **Preflight Guard** | `src/preflight.mjs` | Validates repo checkout & pinned SHA, JDK 17/21, Maven runtime, Tirion CLI, Ollama API/models, and Sonar access before queueing jobs. |
| **Shift Scheduler** | `scripts/night-shift.mjs` | Runs ordered jobs sequentially with `--resume`, `runner.pid` duplicate-start protection, and safe-boundary `pause.flag`. |
| **Dashboard & Control API** | `scripts/dashboard.mjs`, `dashboard/` | Serves the Morning Repair Report, one-card-per-bug Repair Cards, frozen pause/unplug timer, read-only historical guard (`HTTP 403`), and control API (`POST /api/shift/control`). |

## 4. Safety & Recovery Design

1. **Commit binding invariant:** A repair can reach `verified` only if `candidate SHA == replay.testedSha == verify.sha` and `verify.gate === 'OK'`. Stale green scans on older commits are rejected.
2. **No blind patching:** Setup errors (such as running UNIGE tests on JDK 17 instead of JDK 21) never trigger source modifications.
3. **Resumable checkpoints:** Both individual Omega runs (`phase_reused`) and shift queues (`--resume`) skip already-completed steps/jobs after verifying checkout integrity.
4. **Controlled unplug recovery:** `Simulate unplug` stops only the recorded isolated runner PID (`runner.pid`) while keeping the dashboard online. Resume restarts from the saved checkpoint and surfaces the interrupted stage, reused stages, and items completed after recovery.
5. **Path-traversal protection:** Shift and report scripts enforce `safeChildPath()` (`basename()` + `resolve()` + `startsWith(baseDir + sep)`) on CLI-derived paths.
6. **Historical integrity:** Completed/historical shifts refuse mutating control actions with `HTTP 403`.

## 5. Known Failure Modes & Scope Limits

- **Single-policy automated repair:** The automated VNC repair guard currently accepts one exact validated statement (`Thread.currentThread().interrupt();`) for the pinned `java:S2142` finding in `ClientEventHandler.stop()`. It does not claim general autonomous repair across arbitrary repositories.
- **Model output reliability:** Local smaller models (e.g., `qwen3:0.6b`) can emit invalid or wrapped proposals. Invalid proposals are rejected safely with zero source changes committed (see `evidence/blocked-run-89732909/`).
- **No automated merges:** Triage Zero produces verified candidate commits and review packages; a human reviewer always decides whether to merge.
