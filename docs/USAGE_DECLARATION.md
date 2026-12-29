# Round 2 usage declaration

| Tool or service | Use |
| --- | --- |
| Omega, via `@future-agi/omega-core` 1.8.3 | Local orchestration of incident phases and bounded tools. |
| Gemini Developer API, configured as `gemini-3.5-flash-lite` | Structured detection, hypotheses, diagnosis, and remediation previews. The run records the returned model version and token metadata when available. |
| SonarQube Cloud | Optional read-only retrieval of existing code findings. Repository CI can run a separate project scan when configured. |
| Node.js and browser | Local API, dashboard, file-backed state, reviewer session, tests, and demo producer. |
| Codex | Assisted with implementation, debugging, regression tests, verification, and documentation. |

The shipment producer, built-in replay, and evaluation fixtures use synthetic data. The live demo actually runs its synthetic loader and posts the observed failure. The saved evaluation calls Gemini with the synthetic replay fixtures. Model doubles are used for deterministic regression tests. Reviewer decisions, if recorded, are human actions. The agent applies zero changes.

Backend configuration comes from local environment variables. Gemini receives the masked alert, selected evidence excerpts, and relevant investigation context. Tokens and raw local run directories are excluded from the repository. The committed sample artifacts contain synthetic evidence and sanitized workflow events.

Triage Zero was derived from the MIT-licensed NightWatch project, with a separate workspace and SonarQube Cloud configuration. The historical Java repair demonstration used Omega, Tirion, locally served Ollama models, Java and Maven fixtures, and commit-bound SonarQube verification. Those results remain historical records in [evidence](../evidence/). The [MIT license](../LICENSE) applies to the repository.
