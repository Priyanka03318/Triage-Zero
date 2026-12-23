# Omega workflow and evidence

`baseline.ts` runs a configured test command on a pinned Git commit and saves its exit status and output. `repair-workflow.mjs` coordinates four steps supplied by each case:

1. Read the SonarQube finding.
2. Ask Tirion for a repair and save its candidate commit.
3. Replay the regression tests on that commit.
4. Verify that SonarQube analyzed the tested commit and returned an `OK` gate.

`checkpoint.mjs` saves each completed step and an event log. A restarted run validates saved results before reusing them. `sonar-evidence.mjs` checks the scanner task, project, analysis revision, and quality gate. `candidate-statement.mjs` extracts a single statement from Tirion's response for the case adapter to validate.
