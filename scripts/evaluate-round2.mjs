import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { scenarios, validateScenarios } from '../tests/round2-scenarios.mjs';
import { geminiProvider } from '../src/round2/providers.mjs';
import { createRound2Server } from '../src/round2/server.mjs';

const jsonText = value => JSON.stringify(value, null, 2) + '\n';

export async function evaluateRound2({ selected, provider, outputDir }) {
  await mkdir(outputDir);
  const dataDir = await mkdtemp(join(tmpdir(), 'triage-evaluation-'));
  let server;
  try {
    server = await createRound2Server({ dataDir, provider, sonar: { ready: false } });
    await new Promise((done, reject) => server.once('error', reject).listen(0, '127.0.0.1', done));
    const origin = 'http://127.0.0.1:' + server.address().port;
    async function request(path, body, signal = AbortSignal.timeout(10_000)) {
      const response = await fetch(origin + '/api' + path, body === undefined ? { signal } : {
        method: 'POST', headers: { origin, 'x-triage-zero': '1', 'content-type': 'application/json' },
        body: JSON.stringify(body), signal,
      });
      if (!response.ok) throw Error('Evaluation API returned HTTP ' + response.status + ' for ' + path);
      return response;
    }
    const report = { startedAt: new Date().toISOString(), provider: provider.name, model: provider.model,
      plannedCases: selected.length, matchedLabels: 0, executedCases: 0, failedRuns: 0,
      scope: 'Synthetic replay. Label agreement only. Causal and citation quality require human review.', cases: [] };
    const scorePath = join(outputDir, 'scores.json');
    async function saveScores() {
      await writeFile(scorePath + '.tmp', jsonText(report));
      await rename(scorePath + '.tmp', scorePath);
    }
    await saveScores();
    for (const item of selected) {
      const { incident } = await (await request('/incidents', item.input)).json();
      const { runId } = await (await request('/incidents/' + incident.incidentId + '/runs', {})).json();
      const path = '/runs/' + runId;
      const signal = AbortSignal.timeout(320_000);
      let run;
      let trace;
      for (;;) {
        run = await (await request(path, undefined, signal)).json();
        if (['awaiting_review', 'failed'].includes(run.status)) {
          trace = await (await request(path + '/exports/trace.jsonl', undefined, signal)).text();
          const last = trace.trimEnd().split('\n').at(-1);
          if (last && ['package_ready', 'run_failed'].includes(JSON.parse(last).type)) break;
        }
        await delay(350, undefined, { signal });
      }
      const destination = join(outputDir, item.id);
      await mkdir(destination);
      await writeFile(join(destination, 'trace.jsonl'), trace);
      const result = { case: item.id, runId, expected: item.expected, status: run.status, matchedLabels: false, usage: run.usage };
      if (run.status === 'awaiting_review') {
        result.actual = { verdict: run.detection.verdict, domain: run.detection.domain, outcome: run.diagnosis.outcome };
        result.matchedLabels = Object.entries(item.expected).every(([key, expected]) =>
          expected === null || expected === result.actual[key]);
        result.approvalEligible = run.review.eligible;
        result.hypotheses = run.hypotheses.length;
        result.level = item.level ?? 'standard';
        const pkg = await (await request(path + '/exports/package.json')).json();
        const markdown = await (await request(path + '/exports/package.md')).text();
        await writeFile(join(destination, 'package.json'), jsonText(pkg));
        await writeFile(join(destination, 'package.md'), markdown);
      } else {
        result.failure = run.error;
        await writeFile(join(destination, 'failure.json'), jsonText(result));
        report.failedRuns++;
      }
      report.cases.push(result);
      report.executedCases++;
      if (result.matchedLabels) report.matchedLabels++;
      await saveScores();
    }
    report.finishedAt = new Date().toISOString();
    await saveScores();
    return report;
  } finally {
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise(done => server.close(done));
    }
    await rm(dataDir, { recursive: true, force: true });
  }
}

async function main() {
  const coverage = validateScenarios();
  const requested = process.argv.slice(2);
  if (requested.includes('--check-fixtures')) {
    console.log(jsonText(coverage));
    return;
  }
  const provider = geminiProvider();
  if (!provider.ready) throw Error('Set GEMINI_API_KEY and GEMINI_MODEL to run the evaluation.');
  const selected = requested.length ? scenarios.filter(item => requested.includes(item.id)) : scenarios;
  if (!selected.length || (requested.length && selected.length !== new Set(requested).size)) {
    throw Error('Unknown scenario. Available: ' + scenarios.map(item => item.id).join(', '));
  }
  const samples = resolve('samples');
  await mkdir(samples, { recursive: true });
  const outputDir = join(samples, 'round2-' + new Date().toISOString().replace(/[:.]/g, '-'));
  console.log('Saving evaluation artifacts in ' + outputDir);
  const report = await evaluateRound2({ selected, provider, outputDir });
  console.log(jsonText(report));
  if (report.matchedLabels !== selected.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
