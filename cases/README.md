# Repair examples

Each example runs in a separate checkout. The main NightWatch repository contains the workflow and evidence checks.

| Example | What the test checks | Status |
| --- | --- | --- |
| [Vernacular VNC](vernacular-vnc/) | Shutdown preserves the caller's interrupt flag. | Verified through Tirion, regression replay, and SonarQube. |
| [UNIGE Events](unige/) | A storage failure preserves its original exception cause. | Regression tested. The Sonar-led adapter remains experimental because the configured profile did not report `java:S1166`. |

Apply the regression patch at the pinned commit before running a case. A failing regression on the original code establishes that the test catches the bug. Compare it with the result on the repaired commit.
