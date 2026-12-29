# Round 2 investigation traces

A trace is a JSON Lines journal of observable events. Each entry has a run ID, sequence number, UTC timestamp, event type, and data. The dashboard streams the same events through the Investigation page. Human review exports `trace.jsonl` for completed runs, and the API can export traces for failed runs.

| Events | Show |
| --- | --- |
| `stage_changed`, `tool_called`, `tool_returned` | Phase, bounded evidence searches, result count, and source availability. |
| `evidence_added`, `hypothesis_updated`, `claim_dropped` | Source locators, masked excerpts, cited hypotheses and visible reasons a conclusion failed grounding checks. |
| `instruction_ignored` | Text inside the incident data that tried to steer the agent. |
| `model_called`, `model_waiting` | Model purpose and attempt, reported token counts, failure code when present, and the reason for a retry delay. |
| `package_ready`, `run_failed`, `decision_recorded` | Terminal result, fingerprint or safe failure message, and a later human decision when recorded. |

`tool_called` records whether a read was part of the baseline or chosen by the agent, which hypothesis it tests, and why. Evidence IDs link claims to verified excerpts. Log locators use line numbers, and JSON arrays use zero-based item indices. Timestamps are normalized to UTC. The journal publishes workflow events and visible evidence-backed explanations. Private model reasoning and unvalidated drafts are excluded.

The [saved Round 2 evaluation](../samples/) contains the traces and a score report for synthetic replay fixtures. Match scores reflect agreement with the fixture labels. Reviewers can use the trace and package to assess evidence and causal quality.
