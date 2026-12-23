# Triage Zero — Approval Packages

Each approval package bundles the exact evidence a human maintainer needs before accepting or rejecting a candidate fix: the Sonar finding, baseline failure, proposed diff, test replay result, commit-bound Sonar gate, and a review checklist.

> **Policy:** Triage Zero never auto-merges code. Every package requires explicit human review.

---

## Package 1 — Vernacular VNC `java:S2142` (Verified · `2f97a3fa`)

| Field | Value |
| --- | --- |
| **Status** | **Approved for human review (Verified)** |
| **Finding** | `java:S2142` · Issue `AaKXyC4K23VFyXbgKNtY` · `ClientEventHandler.java:81` |
| **Baseline SHA** | `71bf1b2e06b1e2d2f22e2291f1601795e7078f10` |
| **Candidate SHA** | `b95a34c4056be5fefd22440363181ab9f2211847` |
| **Tested SHA** | `b95a34c4056be5fefd22440363181ab9f2211847` (**86 tests passed**) |
| **Sonar Verified SHA** | `b95a34c4056be5fefd22440363181ab9f2211847` (Gate: **`OK`**) |
| **SHA Match** | `candidate == tested == sonar` (**Pass**) |
| **Artifacts** | [repair.json](../evidence/verified-vnc-2f97a3fa/repair.json) · [change.patch](../evidence/verified-vnc-2f97a3fa/change.patch) · [events.ndjson](../evidence/verified-vnc-2f97a3fa/events.ndjson) |

### Review Checklist
- [x] Issue reproduced on baseline commit (`ClientEventHandlerTest.stop` lost interrupt flag)
- [x] Single-line minimal change restores interrupt status (`Thread.currentThread().interrupt();`)
- [x] Regression and all 85 existing tests passed (86/86)
- [x] SonarQube Cloud cleared the active finding on the exact tested commit
- [ ] Human maintainer final merge approval

---

## Package 2 — Vernacular VNC `java:S2142` (Verified · `6673ebb9`)

| Field | Value |
| --- | --- |
| **Status** | **Approved for human review (Verified)** |
| **Candidate / Tested / Sonar SHA** | `8261825b1bcb51909ef8c0b4ff7ac23c4c3dd50b` (**86 tests passed**, Gate **`OK`**) |
| **Artifacts** | [repair.json](../evidence/verified-vnc-6673ebb9/repair.json) · [change.patch](../evidence/verified-vnc-6673ebb9/change.patch) · [events.ndjson](../evidence/verified-vnc-6673ebb9/events.ndjson) |

---

## Package 3 — Vernacular VNC `java:S2142` (Verified in 6-hour shift · `0772a693`)

| Field | Value |
| --- | --- |
| **Status** | **Approved for human review (Verified)** |
| **Candidate / Tested / Sonar SHA** | `0b44382201f4b4d7492cdd9645352677e8a0ae50` (**86 tests passed**, Gate **`OK`**) |
| **Shift Summary** | [morning-report.md](../evidence/six-hour-shift-overnight-01/morning-report.md) · [summary.json](../evidence/six-hour-shift-overnight-01/summary.json) |
| **Artifacts** | [repair.json](../evidence/verified-vnc-0772a693/repair.json) · [events.ndjson](../evidence/verified-vnc-0772a693/events.ndjson) |

---

## Package 4 — Crash/Restart Recovery Proof (`858ec223`)

| Field | Value |
| --- | --- |
| **Status** | **Verified recovery proof** |
| **Interrupted Phase** | `repair` (baseline `discover` checkpoint reused: `reusedBaseline: true`) |
| **Candidate / Tested / Sonar SHA** | `73b6d0802981ba4bd4c97b9667daaef0f326a0af` (Gate: **`OK`**) |
| **Artifacts** | [crash-proof.json](../evidence/crash-proof-858ec223/crash-proof.json) · [events.ndjson](../evidence/crash-proof-858ec223/events.ndjson) · [repair.json](../evidence/crash-proof-858ec223/repair.json) |

---

## Package 5 — Rejected / Blocked Proposal (`89732909`)

| Field | Value |
| --- | --- |
| **Status** | **Rejected by safety guard (No code changed)** |
| **Reason** | `repair: Tirion candidates did not preserve the caller interruption` |
| **Artifacts** | [repair.json](../evidence/blocked-run-89732909/repair.json) |
