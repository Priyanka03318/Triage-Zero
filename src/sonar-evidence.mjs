export function checkAnalysis(analysis, task, project, testedSha) {
  if (!/^[a-f0-9]{40}$/.test(testedSha) || task.status !== 'SUCCESS' ||
      task.componentKey !== project || !task.analysisId || analysis?.key !== task.analysisId ||
      analysis.revision !== testedSha) throw Error('Stale or mismatched Sonar analysis');
  return { taskId: task.id, analysisId: analysis.key, sha: testedSha };
}

export function checkGate(status) {
  if (status !== 'OK') throw Error('Quality gate did not pass');
}
