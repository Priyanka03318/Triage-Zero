import { scenarios, validateScenarios } from '../tests/round2-scenarios.mjs';
import { normalizeInput } from '../src/round2/inputs.mjs';
import { geminiProvider } from '../src/round2/providers.mjs';
import { investigate } from '../src/round2/workflow.mjs';

const coverage = validateScenarios();
const requested = process.argv.slice(2);
const provider = geminiProvider();
if (requested.includes('--check-fixtures')) {
  console.log(JSON.stringify(coverage, null, 2));
} else if (!provider.ready) {
  console.error('Set GEMINI_API_KEY and GEMINI_MODEL to run the evaluation. Use --check-fixtures to validate inputs offline.');
  process.exitCode = 1;
} else {
  const selected = requested.length ? scenarios.filter(item => requested.includes(item.id)) : scenarios;
  if (!selected.length || (requested.length && selected.length !== new Set(requested).size)) {
    console.error('Unknown scenario. Available: ' + scenarios.map(item => item.id).join(', '));
    process.exitCode = 1;
  } else {
    const cases = [];
    for (const item of selected) {
      const run = { runId: 'evaluation-' + item.id };
      try {
        const result = await investigate({ incident: normalizeInput(item.input, false), run, provider,
          sonar: { ready: false }, emit: async () => {} });
        const actual = { verdict: result.detection.verdict, domain: result.detection.domain, outcome: result.diagnosis.outcome };
        const matchedLabels = Object.entries(item.expected).every(([key, expected]) =>
          expected === null || expected === actual[key]);
        cases.push({ case: item.id, expected: item.expected, actual, matchedLabels, usage: run.usage });
      } catch (error) {
        cases.push({ case: item.id, expected: item.expected, matchedLabels: false,
          failure: error.code ?? 'RUN_FAILED', usage: run.usage ?? null });
        if (error.code === 'MODEL_QUOTA') break;
      }
    }
    console.log(JSON.stringify({ provider: provider.name, model: provider.model, plannedCases: selected.length,
      matchedLabels: cases.filter(item => item.matchedLabels).length, executedCases: cases.length,
      scope: 'Synthetic replay. Label agreement only; causal and citation quality require reviewer assessment.', cases }, null, 2));
    if (cases.length !== selected.length || cases.some(item => !item.matchedLabels)) process.exitCode = 1;
  }
}
