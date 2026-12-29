# Round 2 evaluation samples

The runs below used prompt revision `round2-3` and the first twelve incidents. The current code uses `round2-4` and adds three longer, noisier incidents. Rerun the evaluation to measure it.

| Evaluation | Result |
| --- | --- |
| [Full Gemini run](round2-2026-12-29T13-25-25-185Z/scores.json) | 9 of 12 cases matched the fixture labels. Gemini left `scheduler-dependency` inconclusive. `parser-guard` and `recovered-retry` ended after repeated HTTP 503s. |
| [Follow-up for the two failed cases](round2-2026-12-29T13-29-49-590Z/scores.json) | Both cases completed and matched their expected labels. The original score and failure traces are preserved. |

Run `npm run evaluate:round2` with the Gemini project configured. The evaluator uses the fifteen synthetic fixtures in [round2-scenarios.mjs](../tests/round2-scenarios.mjs), runs them through the Round 2 backend, and writes a new dated directory.

- `scores.json` records the expected and actual labels for every case, package approval eligibility, measured usage, and any provider or workflow failures.
- Each completed case includes the dashboard exports `package.json`, `package.md`, and `trace.jsonl`. A package whose labels disagree with the fixture is kept.
- A case whose investigation fails includes `failure.json` and `trace.jsonl`. It has no review package.

The report measures label agreement on synthetic inputs. Judge cited evidence and causal quality by reading the packages and traces. The evaluator records zero human decisions and applies zero changes.
