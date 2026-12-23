# Live NightWatch dashboard

From the repository root, run `npm run dashboard -- <shift-id>` and open [the local dashboard](http://127.0.0.1:4317). Select a job to inspect its results. Repair jobs show the saved Tirion proposal, the regression test result, and the SonarQube quality gate. Expand **Omega event log** to see when each phase started and finished.

The dashboard reads saved run files every few seconds. It works during a shift and after one completes. Closing the dashboard leaves the job queue running.
