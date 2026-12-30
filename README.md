<div align="center">

# Triage Zero

### From an alert to an evidence-backed decision

A read-only incident investigation workspace for data teams, powered by Omega and Gemini.

[Get started](#get-started) · [How it works](#how-it-works) · [Architecture](#architecture) · [Deploying for judges](#deploying-for-judges)

![Node.js 22.18+](https://img.shields.io/badge/Node.js-22.18%2B-32704a?logo=nodedotjs&logoColor=white)
![Omega](https://img.shields.io/badge/Orchestration-Omega-176247)
![Gemini](https://img.shields.io/badge/Analysis-Gemini-276b8c)
![Mode](https://img.shields.io/badge/Mode-Read--only-60785c)
![License](https://img.shields.io/badge/License-MIT-65746b)

</div>

## Try the live demo — judges

**Open [Triage Zero](https://triage-zero-judges.onrender.com/)** in your browser. No installation or API keys are needed.

1. Sign in with username **`judge`** and the password supplied privately by the team.
2. Click **Load sample alert** to import synthetic evidence, then **Run investigation**.
3. Follow live progress on **Investigation**. Open evidence citations to inspect the source file, line, timestamp, and excerpt.
4. Read **Recommendation**, including its risks, validation, and rollback steps.
5. Open **Human review**, choose **Approve recommendation**, **Send back**, or **Reject package**, and enter your reviewer name. Provide a reason when requested. Approval records a decision and applies zero changes.
6. Download any package or trace you want to keep.

The demo runs on Render Free: the first load after inactivity can take about a minute. Stored investigations and review decisions can disappear on restart or redeploy. The shared workspace permits two concurrent investigations and 30 starts per UTC day while its stored data survives. Use synthetic evidence for evaluation; everyone with the judge login can see the shared workspace.

**Access password:** shared privately with judges; never published in this repository. Gemini and SonarQube credentials remain on the server.

![Triage Zero investigation overview](docs/screenshots/overview.png)

## What is Triage Zero?

When a pipeline alert fires, an engineer needs to know what happened, which evidence supports the diagnosis, and what to do next. Triage Zero brings those pieces into one workspace.

Omega coordinates the investigation. Gemini analyzes bounded evidence and develops hypotheses. The backend checks citations against the evidence it collected. An engineer reviews the result and records a decision.

**Every investigation is read-only.** Approval records a human decision against a versioned package. It does not apply a change to the investigated system.

## How it works

```mermaid
flowchart LR
    A["Alert or replay"] --> B["Observe<br/>Collect and mask evidence"]
    B --> C["Investigate<br/>Compare hypotheses"]
    C --> D["Diagnose<br/>Verify citations"]
    D --> E{"Evidence supports<br/>a conclusion?"}
    E -->|"Root cause"| F["Recommend<br/>Propose change and rollback"]
    E -->|"False alarm or inconclusive"| G["Explain finding<br/>or missing evidence"]
    F --> H["Human review"]
    G --> H
    H --> I["Approve / confirm<br/>Reject / send back"]
```

The dashboard follows the same path:

| Page | What you can inspect |
| --- | --- |
| **Inbox** | Incidents, severity, investigation status, and review state |
| **Investigation** | Progress, hypotheses, tool calls, and model activity |
| **Evidence** | Retrieved records and the excerpts behind citations |
| **Timeline & dependencies** | Dated observations and available lineage |
| **Recommendation** | Proposed change, risks, validation, alternatives, and rollback |
| **Human review** | The package, evidence snapshot, downloads, and decision controls |
| **Overall report & Settings** | Run outcomes, usage, and connector configuration |

## Architecture

```mermaid
flowchart TB
    User["Engineer / reviewer"] --> UI["Browser dashboard"]
    UI -->|"Same-origin HTTP + event stream"| API["Node.js backend"]
    Replay["Replay files / sample alert"] --> API
    Producer["Synthetic pipeline producer"] -->|"Authenticated intake"| API
    API --> Store[("Local incident data<br/>run journals and packages")]
    API --> Omega["Omega workflow"]
    Omega --> Reads["Bounded evidence reads<br/>masking and citation checks"]
    Omega -->|"Structured requests<br/>server-side API key"| Gemini["Gemini API"]
    Reads -.->|"Optional read-only findings"| Sonar["SonarQube Cloud"]
    Omega --> Package["Diagnosis and review package"]
    Package --> Store
    Store --> UI
```

The backend keeps the Gemini key on the server. It stores incidents and journals locally under `runs/round2` by default. The dashboard receives the results and progress events. SonarQube findings are supplementary and their source revision is marked unverified.

## Get started

### Prerequisites

- [Node.js](https://nodejs.org/) **22.18 or newer** and npm
- [Git](https://git-scm.com/)
- A Gemini API key for fresh investigations

### 1. Clone and install

```bash
git clone https://github.com/Priyanka03318/Triage-Zero.git
cd Triage-Zero
npm ci --ignore-scripts
```

### 2. Configure the backend

Copy the example environment file.

```powershell
# Windows PowerShell
Copy-Item .env.example .env
notepad .env
```

```bash
# macOS / Linux
cp .env.example .env
```

Add your key to `.env` and keep the configured model or select another available Gemini structured-output model.

```dotenv
GEMINI_API_KEY=your-key-here
GEMINI_MODEL=gemini-3.5-flash-lite
TRIAGE_PORT=4322
```

The optional `TRIAGE_INTAKE_TOKEN` enables the live demo producer. `TRIAGE_SONAR_PROJECT`, `TRIAGE_SONAR_TOKEN`, and `TRIAGE_SONAR_BRANCH` configure the optional SonarQube connector. Keep real credentials in your local environment.

### 3. Start the dashboard

```bash
npm start
```

Open [http://127.0.0.1:4322](http://127.0.0.1:4322) on the same computer. Keep the terminal open while using the app.

1. Select **Load sample alert** in the Inbox.
2. Start the investigation and follow its progress.
3. Open the evidence citations and inspect the diagnosis.
4. Go to **Human review** to examine the package and record a decision.

### Explore without a Gemini key

```bash
npm run demo:recorded
```

This starts the same dashboard with saved Gemini investigations labelled **Recorded run**. Recorded results are useful for exploring the interface and do not make fresh model calls. Each laptop has its own local inbox.

### Run the live pipeline demo

Set a private `TRIAGE_INTAKE_TOKEN` in `.env`, restart the dashboard, and run this in a second terminal:

```bash
npm run demo:pipeline
```

The producer generates a synthetic shipment event, captures the loader rejection, and submits its alert and telemetry to the inbox. See [the demo guide](docs/DEMO.md) for the full walkthrough.

## Deploying for judges

**Live judge dashboard: [triage-zero-judges.onrender.com](https://triage-zero-judges.onrender.com/)**. Verified on 2026-12-30: HTTPS health, judge login, rendered dashboard including the DOMPurify ES module, a live Gemini investigation with synthetic evidence, progress streaming, source citations, and an approval decision that remained visible after a page reload. Judges use a browser and the shared username `judge` with a separately supplied password. They do not need API keys or a local installation.

Use a Render **Free Web Service** with branch `main`, build command `npm ci --ignore-scripts`, start command `npm start`, and health check `/api/health`. Keep one instance. Render supplies `PORT` and `RENDER_EXTERNAL_URL`; the server binds to `0.0.0.0` and validates the configured HTTPS origin. Set `NODE_VERSION=24.22.1`.

Configure these only in Render's environment settings:

| Setting | Value |
| --- | --- |
| `GEMINI_API_KEY` | Existing private Gemini key |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
| `GEMINI_SEED` | `42` |
| `TRIAGE_SONAR_TOKEN` | Existing read-only SonarQube Cloud token |
| `TRIAGE_SONAR_PROJECT` | `Priyanka03318_Triage-Zero` |
| `TRIAGE_JUDGE_PASSWORD` | Private password of at least 16 characters |
| `TRIAGE_DATA_DIR` | `/tmp/triage-zero` on Free |
| `TRIAGE_MAX_CONCURRENT_RUNS` | `2` |
| `TRIAGE_MAX_DAILY_RUNS` | `30` |

Leave `TRIAGE_INTAKE_TOKEN` unset unless live producer intake is needed. Set `TRIAGE_SONAR_BRANCH` only when querying a specific SonarCloud branch. Neither provider credential belongs in Git, dashboard assets, or judge instructions.

**Free demo limitations:** Render sleeps after 15 minutes without traffic, and waking can take about a minute. All incidents, evidence, investigation results, review decisions, and the daily counter use temporary storage and can disappear on restart or redeploy. Export needed packages before leaving. The owner accepted these limits instead of paid persistent storage. Open the link shortly before judging. See [Render's Free documentation](https://render.com/docs/free).

The server allows two simultaneous investigations and 30 starts per UTC day, counting failed starts that became runs. Each investigation has a five-minute deadline, at most 18 model calls, and at most 20 tool calls. These limits reduce shared-key usage; they are not a monetary billing cap. Gemini project quotas and billing still apply. On Free, the daily limit resets when local data is lost.

Judge walkthrough: open the eventual HTTPS link, sign in as `judge`, load a synthetic sample alert or add synthetic evidence, then select **Investigate**. Follow progress, open evidence citations, and record a human review with your reviewer name. Approval records a decision and applies zero changes. Reviewer sessions reset on server restart. Everyone with the shared judge login can see the shared workspace.

A persistent deployment requires a paid service and disk. If approved later, mount the disk at `/var/data` and set `TRIAGE_DATA_DIR=/var/data/triage-zero`. Do not attach a paid disk to this Free demo.

## Checks and evaluation

```bash
npm test
npm run test:coverage
npm run evaluate:round2 -- --check-fixtures
```

The offline fixture check validates the synthetic incidents. With Gemini configured, `npm run evaluate:round2` runs the live evaluation and saves scores, packages, and traces under [samples/](samples/). The scores measure agreement with fixture labels; the evidence and causal explanation still need human review.

## Project map

```text
dashboard/round2/     Browser dashboard
src/round2/           API, provider, input handling, and Omega workflow
scripts/              Server, demo producer, recorded demo, and evaluation
demo/incidents/       Ready-to-import synthetic incident files
tests/                Regression tests and evaluation scenarios
samples/              Saved packages, traces, and evaluation scores
docs/                 Design, demo, model configuration, and handoff
```

## Documentation

- [Demo walkthrough](docs/DEMO.md)
- [Design and architecture](docs/DESIGN.md)
- [Backend and API handoff](docs/ROUND-2-BACKEND.md)
- [Model configuration](docs/MODEL_CONFIG.md)
- [Approval packages](docs/APPROVAL_PACKAGES.md)
- [Investigation traces](docs/REASONING_TRACES.md)
- [Usage declaration](docs/USAGE_DECLARATION.md)

## Provenance and license

Triage Zero started from the team's MIT-licensed NightWatch Java repair project. The earlier code and run records remain in Git history. The Omega dependency and project license carry over. The Round 2 server, agent, dashboard, and tests are new.

Licensed under the [MIT License](LICENSE).
