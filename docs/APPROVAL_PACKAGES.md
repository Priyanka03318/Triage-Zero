# Round 2 approval packages

Open **Human review** for a completed run. Read the diagnosis and its evidence citations, then inspect the proposed change, expected impact, risks, validation, rollback, and alternatives. A credible false alarm provides a cited explanation and a **Confirm false alarm** action. An inconclusive package describes the missing evidence and can be rejected or sent back for investigation.

| Action | Effect |
| --- | --- |
| Approve recommendation | Records acceptance of an evidence-backed remediation preview. |
| Confirm false alarm | Records acceptance of the evidence-backed false-alarm conclusion. |
| Reject package | Records the reviewer's reason. |
| Send back | Records requested evidence or corrections and enables a new follow-up run. |

Every decision applies zero changes and is tied to the package version and fingerprint. Source revision changes block decisions on stale packages. Decisions are separate from immutable exports. Reviewers are identified by name in the local demo session.

A completed run exports `package.json`, `package.md`, and `trace.jsonl`. The JSON package contains provenance, evidence locators and excerpts, hypotheses, timeline and dependencies when available, the diagnosis and confidence rubric, the optional remediation preview, and measured usage. Failed runs have a trace and failure record without a review package.

See the [saved Round 2 evaluation](../samples/) for Gemini-produced packages from synthetic replay fixtures.
