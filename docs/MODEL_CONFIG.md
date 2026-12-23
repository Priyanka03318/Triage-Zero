# Triage Zero — Model Versions, Prompts, Seeds & Configuration

This document records the exact runtime configuration, model versions, prompt templates, and determinism settings used by **Triage Zero**.

## 1. Core Orchestration & Tooling

| Component | Version / Package | Configuration |
| --- | --- | --- |
| **Node.js** | `>=22.18.0` | ESM (`"type": "module"`), built-in `node --test` |
| **Omega** | `@future-agi/omega-core` `1.8.3` | Sequential 4-step workflow (`discover` → `repair` → `replay` → `verify`), `journal: false`, custom atomic JSON checkpoints |
| **Tirion CLI** | `0.4.0.980+ed94bc524628` | `--mode ask --access manual --deny-tool * --no-memory-auto-save --prompt-permission-mode fail-on-ask --reasoning-effort off --timeout 180 --max-output-tokens 80` |
| **Ollama (local)** | Local HTTP API (`127.0.0.1:11434`) | `TIRION_OFFLINE=1`, `TIRION_BUILD_PROVIDER_PROFILE=ollama`, `OLLAMA_NUM_CTX=8192` |
| **SonarQube Cloud** | `sonar-maven-plugin:5.5.0.6356` / `@sonar/scan@5.1.0` | Detached in `Triage-Zero/sonar-project.properties` (requires user's own org & key) |

## 2. Models Observed Locally

- `qwen3:0.6b` (default `TIRION_BUILD_BASE_MODEL`)
- `qwen3:4b`
- `qwen3.5:2b`
- `failure-path-tirion:qwen3`
- `failure-path-tirion:2b`

**Seeds:** Neither Tirion CLI nor `src/investigator.mjs` hardcodes a random seed. The generic investigator (`src/investigator.mjs`) is **100% deterministic rule- and evidence-based** (no LLM randomness). For Ollama/Tirion calls, determinism relies on local model defaults and `--reasoning-effort off --max-output-tokens 80`.

## 3. Exact Prompts Used (in `cases/vernacular-vnc/repair.mjs`)

1. **Attempt 1:**
   > *"In Java, a method catches InterruptedException from Thread.join() and must preserve the current thread interrupted status. What single Java statement goes inside the catch? Return that statement only."*
2. **Attempt 2:**
   > *"Your previous answer did not restore the caller interrupt flag. The catch is already inside a method, so do not add a try/catch or join call. Which single Java statement sets the interrupted status on Thread.currentThread()? Return only that statement."*
3. **Attempt 3:**
   > *"The previous candidate failed validation for Sonar java:S2142. Inside catch (InterruptedException ignored), call the current Thread instance method that restores its interrupt flag. Return one complete Java statement only."*

## 4. Untrusted Data & Secret Handling

- External logs, commit messages, ticket text, and alerts passed through `src/investigator.mjs` are:
  - Masked with `maskSecrets()` (tokens, bearer headers, passwords/API keys, emails, local home paths).
  - Wrapped in `<<<UNTRUSTED_DATA_BEGIN>>>` / `<<<UNTRUSTED_DATA_END>>>` via `sanitizeUntrustedData()` with prompt-injection pattern detection.
- `tirion` runs with `--deny-tool *` so untrusted text cannot trigger tool calls.
- Dashboard UI renders every string with `textContent` (no `innerHTML`).

## 5. Provenance & Hackathon Transparency

- **Triage Zero** is an independent workspace derived from our earlier **NightWatch** project (MIT licensed, fresh Git history, detached Sonar project).
- Added specifically for the incident-investigation rubric: generic read-only `src/investigator.mjs`, `scripts/triage.mjs` CLI, secret masking, prompt-injection delimiter guard, explicit `missingEvidence[]` reporting, 5-stage Investigation & Approval Package UI, persisted `Approve` / `Send back` / `Reject` buttons, and this configuration document.
