# NightWatch morning report: overnight-01

Started: 2026-12-21T13:16:47.750Z  
Finished: 2026-12-22T05:25:25.325Z  
Elapsed: 21696 seconds

**1 verified repairs**, 3 passed checks, 1 reproduced bugs, 3 setup errors, 0 failures reported, 0 blocked repairs. A finished job is not necessarily a successful repair.

| Job | Type | Outcome | Evidence run |
| --- | --- | --- | --- |
| live-vnc-repair | vnc-repair | repair_verified | 0772a693-f1b9-47b8-86f3-b505fd8b96a0 |
| vnc-baseline | baseline | bug_reproduced | overnight-01-vnc-baseline |
| unige-baseline | baseline | setup_error | overnight-01-unige-baseline |
| unige-candidate | baseline | setup_error | overnight-01-unige-candidate |
| vnc-existing-tests | baseline | check_passed | overnight-01-vnc-existing-tests |
| unige-storage-suite | baseline | setup_error | overnight-01-unige-storage-suite |
| vnc-candidate-regression | baseline | check_passed | overnight-01-vnc-candidate-regression |
| vnc-candidate-suite | baseline | check_passed | overnight-01-vnc-candidate-suite |

## Verified code changes

### live-vnc-repair

- Sonar issue: AaKXyC4K23VFyXbgKNtY
- Source: 71bf1b2e06b1e2d2f22e2291f1601795e7078f10
- Candidate, tests and Sonar: 0b44382201f4b4d7492cdd9645352677e8a0ae50
- Tests passed: 86; Sonar gate: OK
- Changed files: See candidate commit
- Diff: runs/0772a693-f1b9-47b8-86f3-b505fd8b96a0/checkout
- Receipt: runs/0772a693-f1b9-47b8-86f3-b505fd8b96a0/repair.json

## Needs review

- unige-baseline: setup_error — Select the JDK required by this repository and rerun the test.
- unige-candidate: setup_error — Select the JDK required by this repository and rerun the test.
- unige-storage-suite: setup_error — Select the JDK required by this repository and rerun the test.
