# Triage Zero

Triage Zero investigates data-platform alerts and hands an evidence-backed remediation proposal to an engineer. Omega runs the workflow, Gemini drafts structured analysis, and SonarQube Cloud can contribute existing read-only code findings.

## Round 2 quick start

Install Git and Node.js 22.18 or newer, then run:

```text
git clone https://github.com/Priyanka03318/Triage-Zero.git
cd Triage-Zero
npm ci
```

1. Copy `.env.example` to `.env`. Use `Copy-Item .env.example .env` in PowerShell or `cp .env.example .env` in Bash. Add your own `GEMINI_API_KEY`. The template selects `gemini-3.5-flash-lite`.
2. Run `npm start` and open [the incident inbox](http://127.0.0.1:4322). Click **Load sample alert**, then **Run investigation**. The sample is a replay and only needs Gemini credentials.
3. For a fresh alert, set a private `TRIAGE_INTAKE_TOKEN` in `.env`, restart the server, and run `npm run demo:pipeline` in a second terminal from the same folder. Start the resulting investigation from the inbox.
4. Open the causal citations and review the proposed validation and rollback. **Approve recommendation**, **Confirm false alarm**, **Reject**, and **Send back** record a human decision against the package version. The agent applies zero changes.

SonarQube Cloud is optional. If you have a token with access to the team project, set `TRIAGE_SONAR_PROJECT=Priyanka03318_Triage-Zero` and `TRIAGE_SONAR_TOKEN` in your local `.env`, then restart. Each laptop starts with its own inbox. Import the sample to create an incident locally. Credentials and previously saved runs stay on the machine that created them.

The workspace includes **Inbox**, **Overall report**, and **Settings**. The sidebar opens dedicated dashboards for Overview, Investigation, Evidence, Timeline & dependencies, Recommendation, and Human review, with a selector for the incident and the run. Human review includes JSON, Markdown, and trace exports.

To look around without a Gemini key, run `npm run demo:recorded`. It opens saved Gemini runs, each labelled **Recorded run**. For the video walkthrough, see the [demo script](docs/DEMO.md) and the ready-made files in [demo/incidents](demo/incidents/).

![Overview of a recorded Gemini investigation](docs/screenshots/overview.png)

See the [Round 2 design](docs/DESIGN.md), [backend handoff](docs/ROUND-2-BACKEND.md), and [submission guide](docs/submission.md) for architecture, API, and demo instructions. Run `npm run test:round2` for the Round 2 regression checks. Run `npm run evaluate:round2 -- --check-fixtures` offline to check the fifteen synthetic incidents, or `npm run evaluate:round2` with Gemini configured to measure label agreement and save packages, traces, and scores in [samples](samples/).

## Provenance and license

Triage Zero started from the team's earlier MIT-licensed NightWatch project, a Java repair demonstration. That code and its run records were removed for Round 2 and remain in the Git history. The Omega dependency and the project license carry over. The Round 2 server, agent, dashboard, and tests are new.

[MIT License](LICENSE)
