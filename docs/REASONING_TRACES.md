# Triage Zero — Reasoning & Execution Traces

This document indexes the **real saved execution and decision traces** exported under `evidence/`. Raw `runs/` directories are excluded from Git because they contain local checkouts and machine-specific paths.

## Saved Omega & Phase Traces

| Trace | Run / Shift | What It Records |
| --- | --- | --- |
| **Crash/restart phase trace** | `858ec223` | `run_started` → `discover` completed → interrupted in `repair` → `run_resumed` → `phase_reused (discover)` → blocked on inline-code proposal → manual parser fix → `run_resumed` → `phase_reused (discover)` → `repair`, `replay`, `verify` completed (`verified`). See [events.ndjson](../evidence/crash-proof-858ec223/events.ndjson) and [crash-proof.json](../evidence/crash-proof-858ec223/crash-proof.json). |
| **6-hour shift queue trace** | `overnight-01` (21,696s) | Timestamped `shift_started`, `job_started`, `job_finished`, `shift_resumed` (`completedJobsReused: 2`), and `shift_finished` across all 8 jobs. See [events.ndjson](../evidence/six-hour-shift-overnight-01/events.ndjson). |
| **Verified VNC repair trace** | `2f97a3fa` | Full `discover` → `repair` → `replay` → `verify` trace and resulting patch. See [events.ndjson](../evidence/verified-vnc-2f97a3fa/events.ndjson). |
| **Verified VNC repair trace** | `6673ebb9` | Full `discover` → `repair` → `replay` → `verify` trace and resulting patch. See [events.ndjson](../evidence/verified-vnc-6673ebb9/events.ndjson). |
| **Verified VNC repair trace** | `0772a693` | Full `discover` → `repair` → `replay` → `verify` trace inside `overnight-01`. See [events.ndjson](../evidence/verified-vnc-0772a693/events.ndjson). |
| **Partial 7-hour shift trace** | `seven-hour-01` | Honest record of 4 completed jobs before the host stopped. See [events.ndjson](../evidence/seven-hour-01-partial/events.ndjson). |
| **Guard rejection receipt** | `89732909` | Records `discover` success followed by `blocked` status when Tirion proposals failed the interrupt-preservation check. See [repair.json](../evidence/blocked-run-89732909/repair.json). |
| **Pause / Unplug / Resume rehearsal trace** | `v2-rehearsal-01` | Records `unplug_simulated` mid-job, `shift_paused` at safe boundary, `shift_resumed` with `reusedJobs` and `interruptedStage`, and clean completion. See [events.ndjson](../evidence/v2-rehearsal-01/events.ndjson). |

## Note on Raw Model Drafts & Chain-of-Thought

- During live runs, Tirion is invoked with `--reasoning-effort off` and `--max-output-tokens 80`, asking for **one Java statement only**; raw responses are written locally to `runs/<run-id>/tirion-attempt-*.json`.
- Those raw local attempt files are not committed inside `evidence/` because `Triage-Zero` was initialized as a clean copy excluding raw `runs/`. Decision outcomes (accepted statement, inline-code parser recovery, and rejection reasons) are recorded in the traces above.
