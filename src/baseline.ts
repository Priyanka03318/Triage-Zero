import { execFile } from 'node:child_process';
import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { withJavaMajor } from './java-runtime.mjs';
import {
  AgentWorkflowRunner, OmegaRuntime, ToolRegistry,
  defineWorkflow, inputStep, outputStep, tool, toolStep,
} from '@future-agi/omega-core';

const execute = promisify(execFile);
const projectRoot = fileURLToPath(new URL('../', import.meta.url));

type BaselineConfig = {
  repoPath: string;
  commit: string;
  cwd: string;
  command: string;
  args: string[];
  timeoutMs: number;
  javaMajor?: 17 | 21;
};

type CommandResult = {
  status: 'passed' | 'command_failed' | 'execution_error';
  exitCode: number | null;
  signal: string | null;
  errorCode: string | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  attempts?: Array<{
    javaMajor?: 17 | 21;
    status: 'passed' | 'command_failed' | 'execution_error';
    errorCode: string | null;
    stderr: string;
    startedAt: string;
    finishedAt: string;
    durationMs: number;
  }>;
};

function parseConfig(raw: string): BaselineConfig {
  const config = JSON.parse(raw) as Partial<BaselineConfig> | null;
  if (!config || typeof config.repoPath !== 'string' || !config.repoPath.trim()
    || typeof config.commit !== 'string' || !/^[a-f0-9]{40}$/.test(config.commit)
    || typeof config.cwd !== 'string' || isAbsolute(config.cwd)
    || typeof config.command !== 'string' || !config.command.trim()
    || !Array.isArray(config.args) || config.args.some(arg => typeof arg !== 'string')
    || typeof config.timeoutMs !== 'number' || !Number.isSafeInteger(config.timeoutMs)
    || config.timeoutMs < 1 || config.timeoutMs > 30 * 60 * 1000
    || (config.javaMajor !== undefined && config.javaMajor !== 17 && config.javaMajor !== 21)) {
    throw new Error('Expected repoPath, a full Git SHA, a relative cwd, command, args, and timeoutMs (1–1800000).');
  }
  return config as BaselineConfig;
}

async function git(repoPath: string, ...args: string[]) {
  const { stdout } = await execute('git', ['-C', repoPath, ...args], {
    encoding: 'utf8', windowsHide: true, timeout: 15000,
  });
  return stdout.trim();
}

async function runTest(config: BaselineConfig, cwd: string): Promise<CommandResult> {
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const attempts: NonNullable<CommandResult['attempts']> = [];

  let testMajor = config.javaMajor;
  let testEnv;
  let preflightError: Error | null = null;

  try {
    const env = { ...process.env };
    delete env.SONAR_TOKEN;
    try {
      testEnv = await withJavaMajor(env, testMajor);
    } catch (error) {
      preflightError = Object.assign(new Error('Java preflight failed'), { code: 'JAVA_SETUP', stderr: String(error) });
      const alternateMajor: 17 | 21 = testMajor === 17 ? 21 : 17;
      try {
        testEnv = await withJavaMajor(env, alternateMajor);
        testMajor = alternateMajor;
        preflightError = null;
      } catch (altError) {
        // Keep original preflight error if alternate also fails
      }
    }

    if (preflightError) {
      throw preflightError;
    }

    const attemptStartedAt = new Date().toISOString();
    const attemptStarted = performance.now();
    try {
      const output = await execute(config.command, config.args, {
        cwd, env: testEnv, timeout: config.timeoutMs, maxBuffer: 8 * 1024 * 1024,
        encoding: 'utf8', windowsHide: true,
      });
      const attemptDuration = Math.round(performance.now() - attemptStarted);
      attempts.push({
        javaMajor: testMajor,
        status: 'passed',
        errorCode: null,
        stderr: output.stderr,
        startedAt: attemptStartedAt,
        finishedAt: new Date().toISOString(),
        durationMs: attemptDuration,
      });
      return {
        status: 'passed', exitCode: 0, signal: null, errorCode: null, timedOut: false, ...output,
        startedAt, finishedAt: new Date().toISOString(), durationMs: Math.round(performance.now() - started), attempts,
      };
    } catch (caught) {
      const error = caught as Error & {
        code?: number | string; signal?: string; killed?: boolean; stdout?: string; stderr?: string;
      };
      const exitCode = typeof error.code === 'number' ? error.code : null;
      const timedOut = error.killed === true && error.signal === 'SIGTERM'
        && performance.now() - attemptStarted >= config.timeoutMs;
      const status: CommandResult['status'] = timedOut || exitCode === null ? 'execution_error' : 'command_failed';
      const errorCode = typeof error.code === 'string' ? error.code : null;
      const attemptDuration = Math.round(performance.now() - attemptStarted);

      const output = {
        status,
        exitCode,
        signal: error.signal ?? null,
        errorCode,
        timedOut,
        stdout: error.stdout ?? '',
        stderr: error.stderr ?? '',
      };

      attempts.push({
        javaMajor: testMajor,
        status,
        errorCode,
        stderr: output.stderr,
        startedAt: attemptStartedAt,
        finishedAt: new Date().toISOString(),
        durationMs: attemptDuration,
      });

      // Check if this failure was due to a Java mismatch / UnsupportedClassVersionError / compiled by a more recent version
      const combinedOutput = `${output.stdout}\n${output.stderr}`;
      const isJavaMismatch = errorCode === 'JAVA_SETUP' ||
        /compiled by a more recent version of the Java Runtime|UnsupportedClassVersionError|invalid target release/i.test(combinedOutput);

      if (isJavaMismatch) {
        const retryMajor: 17 | 21 = testMajor === 17 ? 21 : 17;
        const retryEnv = { ...process.env };
        delete retryEnv.SONAR_TOKEN;
        try {
          const retryTestEnv = await withJavaMajor(retryEnv, retryMajor);
          const retryStartedAt = new Date().toISOString();
          const retryStarted = performance.now();
          const retryOutput = await execute(config.command, config.args, {
            cwd, env: retryTestEnv, timeout: config.timeoutMs, maxBuffer: 8 * 1024 * 1024,
            encoding: 'utf8', windowsHide: true,
          });
          const retryDuration = Math.round(performance.now() - retryStarted);
          attempts.push({
            javaMajor: retryMajor,
            status: 'passed',
            errorCode: null,
            stderr: retryOutput.stderr,
            startedAt: retryStartedAt,
            finishedAt: new Date().toISOString(),
            durationMs: retryDuration,
          });
          return {
            status: 'passed', exitCode: 0, signal: null, errorCode: null, timedOut: false, ...retryOutput,
            startedAt, finishedAt: new Date().toISOString(), durationMs: Math.round(performance.now() - started), attempts,
          };
        } catch (retryCaught) {
          const retryError = retryCaught as Error & {
            code?: number | string; signal?: string; killed?: boolean; stdout?: string; stderr?: string;
          };
          const retryExitCode = typeof retryError.code === 'number' ? retryError.code : null;
          const retryTimedOut = retryError.killed === true && retryError.signal === 'SIGTERM'
            && performance.now() - started >= config.timeoutMs;
          const retryStatus: CommandResult['status'] = retryTimedOut || retryExitCode === null ? 'execution_error' : 'command_failed';
          const retryErrorCode = typeof retryError.code === 'string' ? retryError.code : null;
          const retryDuration = Math.round(performance.now() - retryStarted);
          attempts.push({
            javaMajor: retryMajor,
            status: retryStatus,
            errorCode: retryErrorCode,
            stderr: retryError.stderr ?? '',
            startedAt: retryStartedAt,
            finishedAt: new Date().toISOString(),
            durationMs: retryDuration,
          });
          return {
            status: retryStatus,
            exitCode: retryExitCode,
            signal: retryError.signal ?? null,
            errorCode: retryErrorCode,
            timedOut: retryTimedOut,
            stdout: retryError.stdout ?? '',
            stderr: retryError.stderr ?? '',
            startedAt,
            finishedAt: new Date().toISOString(),
            durationMs: Math.round(performance.now() - started),
            attempts,
          };
        }
      }

      return {
        ...output,
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Math.round(performance.now() - started),
        attempts,
      };
    }
  } catch (caught) {
    const error = caught as Error & { code?: string; stderr?: string };
    const attemptStartedAt = startedAt;
    const attemptDuration = Math.round(performance.now() - started);
    attempts.push({
      javaMajor: testMajor,
      status: 'command_failed',
      errorCode: error.code ?? 'JAVA_SETUP',
      stderr: error.stderr ?? String(error),
      startedAt: attemptStartedAt,
      finishedAt: new Date().toISOString(),
      durationMs: attemptDuration,
    });
    return {
      status: 'command_failed',
      exitCode: 1,
      signal: null,
      errorCode: error.code ?? 'JAVA_SETUP',
      timedOut: false,
      stdout: '',
      stderr: error.stderr ?? String(error),
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: attemptDuration,
      attempts,
    };
  }
}

async function main() {
  const [configArg, runId, extraArg] = process.argv.slice(2);
  if (!configArg || !runId || extraArg || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(runId)) {
    throw new Error('Usage: npm run baseline -- <config.json> <run-id> (lowercase letters, digits, hyphens)');
  }

  const configFile = resolve(configArg);
  const config = parseConfig(await readFile(configFile, 'utf8'));
  const repoPath = await realpath(resolve(dirname(configFile), config.repoPath));
  const checkoutRoot = await realpath(await git(repoPath, 'rev-parse', '--show-toplevel'));
  if (relative(repoPath, checkoutRoot)) throw new Error('repoPath must be the root of the target Git checkout.');
  if (!relative(await realpath(projectRoot), repoPath)) throw new Error('Use a separate target checkout.');
  const commit = await git(repoPath, 'rev-parse', 'HEAD');
  if (commit !== config.commit) throw new Error(`Target HEAD is ${commit}, expected ${config.commit}.`);
  if (await git(repoPath, 'status', '--porcelain', '--untracked-files=all')) {
    throw new Error('Use a clean checkout for a reproducible baseline.');
  }
  const cwd = await realpath(resolve(repoPath, config.cwd));
  const withinRepo = relative(repoPath, cwd);
  if (withinRepo === '..' || withinRepo.startsWith(`..${sep}`) || isAbsolute(withinRepo)) {
    throw new Error('cwd must stay inside the target checkout.');
  }

  const runsDir = join(projectRoot, 'runs');
  const outputDir = join(runsDir, runId);
  await mkdir(runsDir, { recursive: true });
  try {
    await mkdir(outputDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`Run ID ${runId} already exists. Use a new ID to rerun the test.`);
    }
    throw error;
  }

  let commandResult: CommandResult | undefined;
  const baselineTool = tool({
    name: 'run_baseline_test',
    description: 'Run the configured baseline test on the preflighted Git revision.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    execute: async () => {
      commandResult = await runTest(config, cwd);
      return commandResult.status;
    },
  });
  const tools = new ToolRegistry();
  tools.register(baselineTool);
  const { workflow } = defineWorkflow({
    id: 'baseline', name: 'NightWatch baseline',
    steps: [inputStep(), toolStep('test', baselineTool, { arguments: {} }),
      outputStep('result', { inputFrom: 'nodes.test.content' })],
  });
  const runner = new AgentWorkflowRunner({ runtime: new OmegaRuntime({ tools }), journal: false });
  const run = await runner.run(workflow, { input: { runId, commit } });
  if (!commandResult) throw new Error(`Omega did not execute the test (${run.status}).`);

  const outputFile = join(outputDir, 'baseline.json');
  const pendingFile = join(outputDir, 'baseline.pending.json');
  const evidence = {
    schemaVersion: 1, runId, commit, repoPath, cwd,
    command: config.command, args: config.args, timeoutMs: config.timeoutMs, javaMajor: config.javaMajor,
    omega: { workflowId: run.workflowId, runId: run.id, status: run.status },
    ...commandResult,
  };
  await writeFile(pendingFile, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  await rename(pendingFile, outputFile);
  console.log(`Baseline ${evidence.status} on ${commit}. Saved ${outputFile}`);
  if (run.status !== 'succeeded' || evidence.status === 'execution_error') return 2;
  return evidence.status === 'passed' ? 0 : 1;
}

try {
  process.exit(await main());
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(2);
}
