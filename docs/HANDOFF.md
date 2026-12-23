# NightWatch handoff — 22 December 2026

## What NightWatch is

Omega coordinates a failure-handling repair: reproduce a real failure, read the matching SonarQube issue, ask Tirion for a code change, replay the regression and wider tests, and verify Sonar on the **same candidate commit**. It saves evidence for a morning review. A failed baseline is expected evidence when the original code contains the bug; it is not itself a completed repair.

The main product is the reusable workflow in `src/`, with an Omega shift runner in `scripts/night-shift.mjs` and a local evidence dashboard. Vernacular VNC is the first repair case. UNIGE is a separate test repository, not NightWatch's own code or a required dependency.

## Current evidence and limits

| Run | Observed result | Where to look |
| --- | --- | --- |
| `overnight-01` | Completed six-hour shift: 1 verified VNC repair, 1 intentionally reproduced VNC bug, 3 passed checks, 3 historical UNIGE setup errors. The later Java 21 rerun is separate evidence and does not rewrite this shift. | `runs/shift-overnight-01/morning-report.md`, `summary.json`, `events.ndjson` |
| `0772a693-f1b9-47b8-86f3-b505fd8b96a0` | VNC repair verified: 86 tests passed and Sonar gate OK on tested commit `0b44382201f4b4d7492cdd9645352677e8a0ae50`. | `runs/<id>/repair.json`, `events.ndjson`, isolated `checkout` |
| `e2e-vnc-20261222` | A new one-job end-to-end run reproduced the VNC bug and found the Sonar issue, then **blocked** because three Tirion proposals did not preserve caller interruption. No candidate was committed. This is an honest incomplete run. | `runs/shift-e2e-vnc-20261222/morning-report.md`; repair receipt under `runs/89732909-5d87-4eb2-a7cb-16d0f0c62bbd/` |
| UNIGE | The separate Java 21 rerun confirmed the regression fails on original code and the repaired storage suite passes (22 tests). Its Sonar scan has no active S1166 finding, so it is not a second Sonar-led repair proof. | Dashboard's separate rerun card and `runs/unige-java21-*` |

Do not describe all eight historical jobs as fixes. Three were setup errors, three were checks, one reproduced a bug, and one verified a repair. The new end-to-end run remains blocked by Tirion output. The published repo and Sonar analysis may lag local uncommitted changes.

## What was built this session

- Reconnected the local dashboard on `http://127.0.0.1:4317` for `overnight-01`. Reload the page to see current files. To start it in a new terminal: `npm run dashboard -- overnight-01`. For the blocked run, use `npm run dashboard -- e2e-vnc-20261222` instead (stop the existing dashboard first if it holds port 4317).
- Added a morning-report card modeled on the event example: outcomes, Sonar gate, and work needing review. It is generated from saved evidence, not invented successes.
- Expanded each job's detail: failure or setup diagnosis, tested SHA, test result, whether it changed code, and related repair evidence. Repairs show Tirion attempts, phase progress, committed diff, tests, Sonar gate, and event timeline where saved.
- Added read-only report generation. Run `npm run report -- overnight-01` or `npm run report -- e2e-vnc-20261222`. The Markdown and JSON are saved in that shift's `runs/shift-<id>/` folder; raw logs are untouched.
- Added `baselineSha` to future shift records so a failed baseline can be correlated with its verified repair on the exact original commit.

## Continue in this order

1. **Make the automatic VNC path reliable.** Inspect `runs/89732909-5d87-4eb2-a7cb-16d0f0c62bbd/repair.json` and its Tirion responses. Start Ollama and choose a stronger available Tirion model; check its actual configuration rather than assuming one is active. Keep the statement validator. Resume with `npm run repair:vnc -- 89732909-5d87-4eb2-a7cb-16d0f0c62bbd` only after the VNC checkout, JDK 17, Maven, Sonar access, and model are validated. Confirm a fresh run can go from failing baseline to verified candidate without a manual patch. The old verified receipt proves the workflow can succeed, but the new run shows current model reliability is unresolved.
2. **Prove repeatability.** Run another fresh VNC end-to-end job with a new shift ID using `npm run prepare:vnc-shift -- <new-id>` and the generated plan. Require saved failing baseline, Tirion change, regression and full test pass, and Sonar OK on exactly the tested SHA. Do not count a blocked or pre-verified run as that proof.
3. **Add a second genuine issue.** UNIGE can remain a regression fixture, but its present Sonar scan supplies no active S1166 finding. Find another pinned repo/rule with a live issue and a reproducible failure, or establish a live finding for UNIGE. Make repair policy case-driven so more than one issue can pass the same evidence gates. Report unsupported failures honestly.
4. **Complete judge-facing verification.** Re-run crash/restart against the current automatic path, demonstrate a stale-scan rejection and replay rejection, and capture a meaningful unattended run. The historical six-hour log is valid elapsed evidence but includes setup errors; a cleaner six-hour run would make the demo much stronger.
5. **Publish and submit.** Run the full local suite, scan the committed NightWatch SHA in its own Sonar project, push reviewed changes, check GitHub Actions, then record a three-minute demo showing a live agent run plus saved six-hour and restart evidence. Keep tokens and machine-specific paths out of public artifacts. The event also requires a feedback form.

## Commands and local setup

Use PowerShell in `C:\Users\sarof\OneDrive\Desktop\Failure_Path_Repair`:

```powershell
npm test
npm run dashboard -- overnight-01
npm run report -- overnight-01
npm run dashboard -- e2e-vnc-20261222
npm run report -- e2e-vnc-20261222
```

The two dashboard commands are alternatives because both use port 4317. The VNC test repository needs JDK 17, including Maven's Java runtime (`mvn -version`). UNIGE needs JDK 21 for its own tests. Environment and entry-point instructions are in the root `README.md`; verify them before a live repair. `SONAR_TOKEN` is a local secret and must never be printed or committed.

## Honest demo story

Show the VNC baseline failing because the caller interrupt status is lost. Open the verified repair card to show the Tirion proposal, committed code diff, 86 passing tests, and matching Sonar SHA/gate. Show the saved crash/restart evidence and the completed shift report. Then explain that the newer run blocked an invalid Tirion proposal and made **no** code change: this demonstrates the guard, while also identifying the reliability work still needed. Do not present a blocked run as a successful repair or the separate UNIGE Java 21 rerun as part of the old shift.
