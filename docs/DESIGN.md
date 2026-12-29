# Triage Zero design

## Purpose

Triage Zero takes one alert from a data platform, works out what went wrong, and hands an engineer a cited package to approve, reject, or send back. It is an advisor. It has no code path that changes an investigated system.

## Architecture

```mermaid
flowchart LR
  P["Shipment pipeline (live)"] --> IN["Alert intake"]
  F["Incident files (replay)"] --> IN
  IN --> M["Mask secrets, index records"]
  M --> O["Omega stages"]
  O <--> T["Read-only evidence tools"]
  O <--> G["Gemini, structured output"]
  O --> C["Citation and evidence checks (code)"]
  C --> K["Fingerprinted package"]
  K --> H{"Human decision"}
```

| Component | Responsibility |
| --- | --- |
| Node.js server and dashboard | Receive alerts, stream progress, serve packages, record decisions. Listens on the local address only. |
| Omega 1.8.3 | Runs the Observe, Investigate, Diagnose, and Recommend stages. |
| Gemini | Proposes hypotheses, chooses reads, explains the cause, and drafts the fix. |
| Evidence tools | Eight read-only searches over the incident's records. The model supplies a tool name and search terms and never a path, address, or command. |
| SonarQube Cloud (optional) | Adds existing code findings. They are marked as unverified and cannot prove a cause alone. |

## How an investigation runs

1. **Observe.** Input is masked. Every tool runs once so the model starts with the alert, the most relevant log lines, recent changes, metrics, schema, access, and lineage. Repeated log lines are grouped so that one rare error is not buried under hundreds of symptoms.
2. **Investigate.** The model compares causes and picks reads that could rule one out. For anything other than a false alarm, code asks it to continue when it has fewer than two causes or has not run a targeted read of its own. After two reminders the run moves on and records the unmet check.
3. **Diagnose.** The model drafts a mechanism and causal chain. Code decides whether the evidence supports it.
4. **Recommend.** A supported cause gets a specific change with risks, impact, validation, and rollback. Causes outside the team, such as a provider outage, get a workaround.
5. **Review.** The run stops. Only a person can record a decision.

## Why the result can be trusted

| Risk | Control |
| --- | --- |
| Invented evidence | Every citation must match a stored record from this run exactly. A failed diagnosis or recommendation is sent back once with the reasons, then withheld. |
| Overconfident cause | A root cause needs two independent operational sources, a cited chain in time order, and a real incident. Otherwise the result is inconclusive and lists what is missing. |
| Model-set confidence | Code awards the points. The score measures evidence and is not a probability. |
| Instructions hidden in data | All records are passed as untrusted data. Steering text is shown to the reviewer. The model has no tool that can write or approve. |
| Leaked secrets | Masking runs on import and again before each Gemini request. |
| Outdated approval | The package is tied to the evidence revision. If the evidence changes, a pending package cannot be approved and an approved one is marked as changed. |
| Provider failure | Rate limits and server errors retry inside a five-minute limit. A run that still fails says so and produces no package. |

## Limits

- The live demo sends a snapshot from a local pipeline. It does not poll a cloud account.
- Reviewer names are typed and not verified.
- Diagnosis quality depends on Gemini and can vary between runs.
- Masking and steering detection use patterns and cannot catch everything.
- The evaluation is synthetic and written by the team. It measures label agreement.

See [model configuration](MODEL_CONFIG.md), [approval packages](APPROVAL_PACKAGES.md), and [traces](REASONING_TRACES.md).
