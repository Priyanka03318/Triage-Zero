# Model configuration

| Setting | Value |
| --- | --- |
| Provider | Gemini Developer API, `v1beta` `generateContent`, JSON Schema output |
| Model | `GEMINI_MODEL`, default `gemini-3.5-flash-lite` |
| Prompt revision | `round2-4`, in [workflow.mjs](../src/round2/workflow.mjs). One shared instruction plus one each for investigate, diagnose, and recommend. |
| Seed | `GEMINI_SEED`, default 42. It reduces variation but does not guarantee identical output. |
| Temperature | Model default. Google advises against lowering it for Gemini 3 models. |
| Output limit | 8,192 tokens per response |
| Run limits | 5 minutes, 18 Gemini calls including retries, 20 evidence reads |
| Request limit | 35 seconds |
| Rate limits (HTTP 429) | Up to 3 retries per step. Uses `Retry-After`, otherwise 10, 20, and 40 seconds. |
| Server and network errors | Up to 3 retries per step, after 2, 5, and 10 seconds |
| Invalid JSON | One repair attempt |

Each package records the model version, prompt revision, seed, token counts, calls, reads, and duration. `callsWithoutUsage` counts calls for which Gemini reported no tokens, such as failed requests. Token totals cover the remaining calls.
