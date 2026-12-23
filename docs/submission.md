# NightWatch submission draft

## Project description

NightWatch takes a failure handling issue from SonarQube Cloud through a proposed repair, regression tests, and a quality gate. Omega coordinates the work and saves checkpoints. Tirion proposes the change. The workflow verifies that the repair, tests, and Sonar analysis all refer to the same Git commit. In the morning, developers can review the candidate commit and the evidence behind its result.

The VNC example shows why the workflow matters. Interrupting a shutdown call should leave the caller's interrupt flag set. The original code lost that flag. The verified candidate restores it, passes the regression and 85 existing tests, and clears the Sonar issue on the tested commit.

## Evidence to include

| Claim | Evidence |
| --- | --- |
| Real regression | VNC regression patch and Maven output showing one failed assertion on the original behavior |
| Verified repair | Repair commit `ce14a39b06ec5deb67abff78133d3cc865598a7f` from the first end to end run, with matching test and Sonar commit IDs |
| Recovery | Restart trace for run `858ec223-df2d-4a13-ae4a-d0cee5d5d95c`, including the saved discovery checkpoint, initial parser failure, and eventual verified result |
| Guard behavior | Local tests for failing replay, failing quality gate, and stale Sonar evidence, plus the live trace showing invalid Tirion proposals blocked |
| NightWatch code health | [SonarQube Cloud project](https://sonarcloud.io/project/overview?id=failure-path-repair-nightshift_failure-path-repair). The supplied overview screenshot shows a passed quality gate, zero open or confirmed issues, 46.0% coverage, and 5.3% duplication. |
| Unattended work | The completed `overnight-01` summary records 21,696 elapsed seconds and eight job outcomes. Attach its timestamped trace and final summary, and describe each observed outcome. UNIGE jobs in this shift replay tests on pinned commits. |

## Three-minute demo outline

| Time | What to show |
| --- | --- |
| 0:00–0:30 | Show the VNC shutdown assertion failing and explain what the caller loses |
| 0:30–1:15 | Show Omega selecting the Sonar issue, the Tirion proposal, and the resulting Git diff |
| 1:15–1:50 | Show the stopped process and restart trace, including the reused discovery checkpoint and the parser recovery |
| 1:50–2:25 | Show 86 passing tests and the matching Sonar commit with a passing gate |
| 2:25–2:55 | Show timestamps and outcomes from the completed unattended run, plus where developers find the candidate the next morning |

## Submission items still to attach

- Public project repository with setup and replay instructions.
- Recheck NightWatch's [SonarQube Cloud overview](https://sonarcloud.io/project/overview?id=failure-path-repair-nightshift_failure-path-repair) after the current local changes are committed and scanned. The supplied screenshot shows a passing gate for the analysis available when it was captured; it does not establish a scan of the current uncommitted work. The VNC Sonar project is evidence for the example repair.
- Attach the completed six-hour log and a video of three minutes or less. Include footage of Tirion used on the project.
- Event feedback form.

Run artifacts are ignored by Git. Review the evidence before uploading it and remove machine-specific paths from any public copies. Save the original timestamped records for judging.
