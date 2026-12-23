import { appendEvent, saveReceipt } from './checkpoint.mjs';
import { checkGate } from './sonar-evidence.mjs';
import {
  AgentWorkflowRunner, OmegaRuntime, ToolRegistry, defineWorkflow,
  inputStep, outputStep, tool, toolStep,
} from '@future-agi/omega-core';

const phaseOrder = ['discover', 'repair', 'replay', 'verify'];
const commitSha = /^[a-f0-9]{40}$/;

function checkPhaseEvidence(phase, evidence, steps) {
  if (!evidence || typeof evidence !== 'object') throw Error('Phase returned no evidence');
  if (phase === 'repair' && !commitSha.test(evidence.candidate)) throw Error('Missing repair commit SHA');
  if (phase === 'replay' && evidence.testedSha !== steps.repair?.candidate) {
    throw Error('Replay did not test the repair commit');
  }
  if (phase === 'verify') {
    if (evidence.sha !== steps.replay?.testedSha) throw Error('Sonar did not analyze the tested commit');
    checkGate(evidence.gate);
  }
}

export async function runRepairWorkflow({ id, name, runId, dir, receipt, resume, phases, validateReuse }) {
  if (!id || !runId || !dir || !receipt?.steps ||
      phaseOrder.some(phase => typeof phases?.[phase] !== 'function') ||
      (resume && typeof validateReuse !== 'function') ||
      (!resume && Object.keys(receipt.steps).length)) throw Error('Incomplete repair workflow configuration');
  const save = () => saveReceipt(dir, receipt);
  const event = (type, data) => appendEvent(dir, type, data);
  await save();
  await event(resume ? 'run_resumed' : 'run_started', { runId, inFlight: receipt.inFlight?.name || null });
  const registry = new ToolRegistry();
  const steps = [inputStep()];
  for (const phase of phaseOrder) {
    const worker = tool({ name: phase, description: phase,
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: async () => {
        if (receipt.status === 'blocked') return 'blocked';
        if (receipt.steps[phase]) {
          try {
            checkPhaseEvidence(phase, receipt.steps[phase], receipt.steps);
            await validateReuse(phase, receipt);
            await event('phase_reused', { phase });
            return 'already completed';
          } catch (error) {
            receipt.status = 'blocked';
            receipt.error = phase + ': ' + error.message;
            await save();
            await event('phase_failed', { phase, error: receipt.error });
            return 'blocked';
          }
        }
        receipt.inFlight = { name: phase, startedAt: new Date().toISOString() };
        await save();
        await event('phase_started', { phase });
        try {
          const evidence = await phases[phase]();
          checkPhaseEvidence(phase, evidence, receipt.steps);
          receipt.steps[phase] = evidence;
          receipt.inFlight = null;
          await save();
          await event('phase_completed', { phase });
        } catch (error) {
          receipt.status = 'blocked';
          receipt.error = phase + ': ' + (error.code !== undefined ?
            'command failed (' + error.code + ')' : error.message);
          receipt.inFlight = null;
          await save();
          await event('phase_failed', { phase, error: receipt.error });
        }
        return receipt.status;
      },
    });
    registry.register(worker);
    steps.push(toolStep(phase + '_step', worker, { arguments: {} }));
  }
  steps.push(outputStep('result', { inputFrom: 'nodes.verify_step.content' }));
  const { workflow } = defineWorkflow({ id, name, steps });
  const result = await new AgentWorkflowRunner({ runtime: new OmegaRuntime({ tools: registry }), journal: false })
    .run(workflow, { input: { runId } });
  receipt.omegaRunId = result.id;
  receipt.omegaRunIds = [...(receipt.omegaRunIds || []), result.id];
  receipt.status = result.status === 'succeeded' && receipt.status !== 'blocked' &&
    phaseOrder.every(phase => receipt.steps[phase])
    ? 'verified' : 'blocked';
  await save();
  await event('run_finished', { status: receipt.status });
  return receipt;
}
