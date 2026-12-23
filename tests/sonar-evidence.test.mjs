import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAnalysis, checkGate } from '../src/sonar-evidence.mjs';

test('bind the exact tested commit to the completed task and project', () => {
  const sha = 'a'.repeat(40);
  const task = {id:'task', status:'SUCCESS', componentKey:'demo', analysisId:'analysis'};
  const analysis = {key:'analysis', revision:sha};
  assert.deepEqual(checkAnalysis(analysis, task, 'demo', sha), {taskId:'task',analysisId:'analysis',sha});
  for (const overrides of [{key:'other'}, {revision:'b'.repeat(40)}, {revision:undefined}]) {
    assert.throws(() => checkAnalysis({...analysis,...overrides}, task, 'demo', sha));
  }
  assert.throws(() => checkAnalysis(analysis, task, 'another-project', sha));
  assert.throws(() => checkAnalysis(analysis, {...task,status:'FAILED'}, 'demo', sha));
});

test('only an explicit passing gate is accepted', () => {
  checkGate('OK');
  for (const status of ['ERROR','WARN','NONE',undefined]) assert.throws(() => checkGate(status));
});
