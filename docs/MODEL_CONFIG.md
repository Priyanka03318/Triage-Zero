# Round 2 model configuration

| Setting | Round 2 value |
| --- | --- |
| Provider and operation | Gemini Developer API `v1beta` `generateContent` with JSON Schema output. |
| Model | `GEMINI_MODEL` defaults in [.env.example](../.env.example) to `gemini-3.5-flash-lite`. Copy the template and supply a project-owned `GEMINI_API_KEY`. |
| Prompt and schemas | Prompt revision `round2-3`. The [workflow source](../src/round2/workflow.mjs) contains the instructions, phase-specific input, JSON schemas, and checks. |
| Sampling | No explicit temperature or seed. Repeated requests can vary. The request caps output at 4,096 tokens. |
| Run limits | Up to five minutes, 14 Gemini attempts, and 20 tool calls. A Gemini request has a 35-second deadline within the run deadline. |
| Throttling | HTTP 429 retries the same request up to three times. The backend honors `Retry-After` when available and otherwise waits 10, 20, then 40 seconds. Each attempt counts against the run budget. Server errors and invalid output retain a separate bounded retry. |
| Usage | Package and evaluation records include the configured model, returned model version, prompt revision, model and tool counts, duration, and available token metadata. Incomplete token totals are null. |

The workflow treats evidence and prior model output as untrusted data. It masks credentials at import and at the provider boundary, validates response structure, and checks cited quotations against the stored excerpts. SonarQube Cloud is optional and supplies existing findings through a separate read-only connector.

Use the project’s active limits in [Google AI Studio](https://aistudio.google.com/docs/rate-limits) when planning demo or evaluation runs. The model configuration alone does not verify the key, quota, or service availability.
