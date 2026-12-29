export const tabs = [
  ['overview', 'Overview'], ['investigation', 'Investigation'], ['evidence', 'Evidence'],
  ['timeline', 'Timeline & dependencies'], ['recommendation', 'Recommendation'], ['review', 'Human review'],
];

export const e = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const labels = {
  awaiting_review: 'Awaiting review', real_incident: 'Real incident', false_alarm: 'False alarm',
  root_cause_found: 'Root cause found', sent_back: 'Sent back', unknown: 'Unknown', UNKNOWN: 'Unknown', NONE: 'No severity',
  sql_transformation: 'SQL / transformation', gcp_service: 'GCP service', auth_connectivity: 'Access / connectivity',
  infra_config_change: 'Infrastructure / config', api_dependency: 'API / dependency', code_defect: 'Code defect',
};
export const label = value => labels[value] ?? String(value ?? '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
export const number = value => Number.isFinite(value) ? value.toLocaleString() : '—';
export const time = value => value ? String(value).replace('T', ' ').replace(/(?:\.\d+)?Z$/, ' UTC') : 'Time unavailable';
export const incidentLink = (id, run, tab = 'overview') =>
  '#/incident/' + encodeURIComponent(id) + '/' + encodeURIComponent(run || '-') + '/' + tab;
export const approvalLabel = run => run?.diagnosis?.outcome === 'false_alarm' ? 'Confirm false alarm' : 'Approve recommendation';
const severityNames = { SEV1: 'Critical', SEV2: 'High', SEV3: 'Moderate', SEV4: 'Low' };
const severityDetail = { SEV1: 'Widespread outage or data loss.', SEV2: 'An important output is failing, stale, or wrong.',
  SEV3: 'Impact is limited or there is a workaround.', SEV4: 'Minor issue with no observed user impact.' };
const severityLabel = value => severityNames[value] ? severityNames[value] + ' · ' + value : label(value);
const severity = value => severityNames[value] ?
  `<span class="severity ${e(value.toLowerCase())}"
    title="${e(severityDetail[value])}">${e(severityLabel(value))}</span>` : state(value);
const pill = (text, tone = '') => `<span class="pill ${tone}">${e(text)}</span>`;
const state = value => pill(label(value), ['approved', 'root_cause_found', 'live', 'supported', 'fresh'].includes(value)
  ? 'ok' : ['failed', 'rejected', 'stale', 'SEV1'].includes(value) ? 'bad' :
    ['inconclusive', 'awaiting_review', 'pending', 'running', 'sent_back', 'unavailable', 'SEV2'].includes(value) ? 'warn' : '');
const empty = (title, body, action = '') =>
  `<div class="empty"><strong>${e(title)}</strong><p>${e(body)}</p>${action}</div>`;
const stats = items => '<dl class="stats">' + items.map(([name, value, note = '', tone = '']) =>
  `<div class="stat"><dt>${e(name)}${note ? `<span class="pill ${tone}">${e(note)}</span>` : ''}</dt><dd>${e(value)}</dd></div>`).join('') + '</dl>';
// Bar heights come from classes (bar-0 to bar-20) because the page policy blocks inline styles.
const columns = data => {
  const rows = Object.entries(data ?? {});
  const max = Math.max(1, ...rows.map(([, count]) => count));
  return rows.length ? `<ul class="columns">${rows.map(([key, count]) => `<li><strong>${e(number(count))}</strong>
    <span class="column bar-${Math.round(count / max * 20)}" aria-hidden="true"></span><span class="column-name">${e(label(key))}</span></li>`).join('')}</ul>`
    : empty('No data in this range', 'Change the report filters or run an investigation.');
};
const scoreCells = score => `<div class="cells" role="img" aria-label="${e(score)} out of 100">${Array.from({ length: 20 }, (_, i) =>
  `<span class="${i < Math.round(score / 5) ? 'on' : ''}"></span>`).join('')}</div>`;
const section = (title, content, accessory = '') =>
  `<section class="panel"><div class="panel-head"><h2>${e(title)}</h2>${accessory}</div>${content}</section>`;
const btn = (name, action, variant = 'secondary', attrs = '') =>
  `<button type="button" class="button ${variant}" data-action="${action}" ${attrs}>${e(name)}</button>`;
const head = (title, sub, actions = '') => `<div class="page-head"><div><h1>${e(title)}</h1><p class="sub">${e(sub)}</p></div>
  <div class="actions">${actions}</div></div>`;
const meter = (value, name, max = 100) =>
  `<progress class="gauge" aria-label="${e(name)}" value="${Number(value) || 0}" max="${Math.max(1, Number(max) || 0)}"></progress>`;
const list = values => values?.length ? '<ul>' + values.map(value => '<li>' + e(value) + '</li>').join('') + '</ul>' : '<p class="muted">None recorded.</p>';
const keys = rows => '<dl class="key-list">' + rows.map(([key, value]) =>
  `<div><dt>${e(key)}</dt><dd>${e(value)}</dd></div>`).join('') + '</dl>';
const citations = refs => [...new Set((refs ?? []).map(ref => ref.evidenceId))].map(id =>
  `<button type="button" class="citation" data-evidence="${e(id)}" aria-label="Open evidence ${e(id)}">${e(id)}</button>`).join('');
const claim = item => item ? `<p>${e(item.statement)}</p>${citations(item.citations)}` : '<p class="muted">Evidence not available.</p>';
const start = (id, text = 'Run investigation', variant = 'primary') => btn(text, 'start', variant, `data-id="${e(id)}"`);
const select = (name, title, options, value) => `<label>${e(title)}<select name="${e(name)}">${options.map(([id, text]) =>
  `<option value="${e(id)}"${id === value ? ' selected' : ''}>${e(text)}</option>`).join('')}</select></label>`;

export function inbox({ incidents, total, incidentCount, health, report, filters, offset, pageSize }) {
  const readiness = health?.modelReady ? pill('Gemini configured', 'ok') : pill('Gemini setup needed', 'warn');
  const active = report ? (report.status.running ?? 0) + (report.status.queued ?? 0) : null;
  const pending = report?.review.pending ?? (report ? 0 : null);
  const table = incidents.length ? `<div class="ledger"><table>
    <thead><tr><th scope="col">Incident</th><th scope="col">Severity</th><th scope="col">Investigation</th><th scope="col">Review</th><th scope="col">Source</th><th scope="col">Action</th></tr></thead>
    <tbody>${incidents.map(item => {
      const status = item.latestRun?.status;
      const link = incidentLink(item.incidentId, item.latestRun?.runId, status === 'running' || status === 'queued' ? 'investigation' : 'overview');
      const tone = status === 'failed' ? 'failed' : status ? String(item.latestRun?.severity ?? '').toLowerCase() : 'new';
      return `<tr class="row-${e(tone || 'none')}"><td><a class="table-link" href="${link}">${e(item.title)}</a>
        <span class="row-meta">${e(item.alert?.resourceId)} / ${e(time(item.alert?.observedAt))}</span></td>
        <td data-label="Severity">${item.latestRun?.severity ? severity(item.latestRun.severity) : '—'}</td>
        <td data-label="Investigation">${state(status ?? 'Not investigated')}</td>
        <td data-label="Review">${state(item.latestRun?.reviewState ?? 'Unavailable')}</td>
        <td data-label="Source">${state(item.sourceMode)}</td>
        <td data-label="Action">${status ? `<a class="button secondary" href="${link}">Open</a>` :
          start(item.incidentId, 'Investigate')}</td></tr>`;
    }).join('')}</tbody></table></div>` : empty(
    incidentCount ? 'No incidents match these filters' : 'No incidents yet',
    incidentCount ? 'Adjust your search or filters.' : 'Add a replay or send an alert from your live pipeline.',
    incidentCount ? '' : btn('Add incident', 'add'));
  return head('Incident inbox', 'Investigate pipeline alerts and review evidence-backed recommendations.',
    (incidentCount ? readiness + btn('Load sample alert', 'sample') : '') + btn('Add incident', 'add', 'primary')) +
    (incidentCount ? '' : `<section class="intro"><div class="intro-copy"><h2>Investigate an alert</h2>
      <p>Trace an alert to the change that caused it, inspect competing explanations, and review a proposed fix.</p>
      <div class="actions">${btn('Load sample alert', 'sample', 'secondary')} ${readiness}</div></div>
      <div class="signal-board"><strong>Investigation path</strong><ol>
      <li><i></i><span>Observe</span><span>Alert and severity</span></li>
      <li><i></i><span>Investigate</span><span>Hypotheses and evidence</span></li>
      <li><i></i><span>Diagnose</span><span>Causal chain</span></li>
      <li><i></i><span>Review</span><span>Human decision</span></li></ol></div></section>`) +
    stats([['Incidents', number(incidentCount)], ['Active runs', number(active), active ? 'Running' : '', 'ok'],
      ['Awaiting review', number(pending), pending ? 'Your turn' : '', 'ok'],
      ['Inconclusive', number(report?.outcomes.inconclusive ?? (report ? 0 : null)), report?.outcomes.inconclusive ? 'Needs evidence' : '', 'warn']]) +
    `<div class="${incidentCount ? 'inbox-grid' : ''}">` + section('Incidents', `<form id="inbox-filters" class="filters">
       <label class="search">Search<input name="query" type="search" value="${e(filters.query)}" placeholder="Incident, resource, or signal"></label>
       ${select('source', 'Source', [['', 'All'], ['live', 'Live'], ['replay', 'Replay']], filters.source)}
       ${select('severity', 'Severity', ['', 'SEV1', 'SEV2', 'SEV3', 'SEV4', 'NONE', 'UNKNOWN'].map(id => [id, id ? severityLabel(id) : 'All']), filters.severity)}
       ${select('domain', 'Domain', [['', 'All'], ...['pipeline_failure', 'schema_change', 'sql_transformation', 'gcp_service',
    'auth_connectivity', 'infra_config_change', 'api_dependency', 'data_quality', 'code_defect', 'unknown'].map(id => [id, label(id)])], filters.domain)}
       ${select('review', 'Review', ['', 'pending', 'approved', 'rejected', 'sent_back'].map(id => [id, id ? label(id) : 'All']), filters.review)}
       <button class="button secondary">Filter</button></form>
       <details class="severity-guide"><summary>What do severity levels mean?</summary>
       <dl>${Object.keys(severityNames).map(key => `<div><dt>${e(severityLabel(key))}</dt><dd>${e(severityDetail[key])}</dd></div>`).join('')}</dl>
       <p>Severity describes the incident's impact. Confidence describes the strength of the evidence behind the diagnosis.</p></details>${table}
       ${total > pageSize ? `<div class="actions">${btn('Previous', 'previous', 'secondary', offset ? '' : 'disabled')}
       <span class="muted">${offset + 1}–${Math.min(offset + pageSize, total)} of ${total}</span>
       ${btn('Next', 'next', 'secondary', offset + pageSize < total ? '' : 'disabled')}</div>` : ''}`) +
    (incidentCount ? `<div class="stack">${section('Diagnostic outcomes', columns(report?.outcomes))}${section('Review decisions', columns(report?.review))}</div>` : '') + '</div>';
}

export function workflowPicker(tab, incidents) {
  const title = tabs.find(([id]) => id === tab)?.[1] ?? 'Overview';
  const rows = incidents.map(incident => {
    const reviewable = incident.latestRun?.status === 'awaiting_review';
    return `<li><div><strong>${e(incident.title)}</strong><span class="row-meta">${e(incident.alert?.resourceId)} / ${e(time(incident.alert?.observedAt))}</span></div>
      <div class="actions">${state(reviewable ? 'awaiting_review' : incident.latestRun?.status ?? 'Not investigated')}
      <a class="button secondary" href="${incidentLink(incident.incidentId, incident.latestRun?.runId, tab)}">Open ${e(title.toLowerCase())}</a></div></li>`;
  });
  return head(title, 'Choose an incident to open this dashboard.') + section('Choose an incident',
    rows.length ? `<ul class="incident-picker">${rows.join('')}</ul>` :
      empty('No incidents yet', 'Add an alert from the inbox.', '<a class="button secondary" href="#/inbox">Open inbox</a>'));
}

export function incidentView(route, incident, run, runs, events, connection, evidenceQuery) {
  const tab = tabs.find(([id]) => id === route.tab)?.[0] ?? 'overview';
  const diagnosis = run?.diagnosis;
  const finished = Boolean(diagnosis);
  const title = tabs.find(([id]) => id === tab)[1];
  const failure = run?.status === 'failed';
  const runOptions = runs.map(item => [item.runId, `${time(item.startedAt)} · ${label(item.runId === run?.runId ? run.status : item.status)}${item.runMode === 'recorded' ? ' · Recorded' : ''}`]);
  if (!run || !runs.some(item => item.runId === run.runId)) {
    runOptions.unshift([run?.runId ?? '-', run ? 'Selected run' : 'Select a run']);
  }
  let panel;
  switch (tab) {
    case 'investigation': panel = investigation(run, events, connection); break;
    case 'evidence': panel = evidence(run, events, evidenceQuery); break;
    case 'timeline': panel = timeline(run); break;
    case 'recommendation': panel = recommendation(run); break;
    case 'review': panel = review(route, run); break;
    default: panel = overview(incident, run);
  }
  return `${tab === 'review' ? head(title, incident.title) : head(title, incident.title, !run || failure ?
      start(incident.incidentId, failure ? 'Retry investigation' : 'Run investigation') :
      (finished && tab !== 'review' ? `<a class="button primary" href="${incidentLink(route.incidentId, run.runId, 'review')}">Open human review</a>` : ''))}
    <div class="incident-context">
    <div><strong>${e(incident.alert?.resourceId ?? 'Incident')}</strong><div class="run-meta">${state(incident.sourceMode)}${run?.runMode === 'recorded' ? pill('Recorded run', 'warn') : ''}${state(run?.status ?? 'Not investigated')}
    ${run?.detection?.severity ? severity(run.detection.severity) : ''}
    ${finished && run.review.reviewState !== 'pending' ? state(run.review.reviewState) : ''}${finished && run.review.freshness !== 'fresh' ? state(run.review.freshness) : ''}
    ${run?.parentRunId ? `<a class="pill" href="${incidentLink(route.incidentId, run.parentRunId, 'review')}">Previous review</a>` : ''}</div></div>
    <div class="actions">${runs.length ? `<label class="run-select">Investigation run<select id="run-select">${runOptions.map(([id, description]) =>
    `<option value="${e(id)}"${id === (run?.runId ?? '-') ? ' selected' : ''}>${e(description)}</option>`).join('')}</select></label>` : ''}
    <a class="button secondary" href="#/work/${tab}">Switch incident</a></div></div>
    ${failure && tab !== 'review' ? `<p class="callout bad" role="alert">${e(run.error?.message ?? 'Investigation failed.')}</p>` : ''}${panel}`;
}

function overview(incident, run) {
  const d = run?.diagnosis;
  const alert = section('Original alert', `<p>${e(incident.alert?.message)}</p>${keys([
    ['Observed', time(incident.alert?.observedAt)], ['Resource', incident.alert?.resourceId],
    ['Signal', incident.alert?.signal], ['Evidence source', label(incident.sourceMode)],
  ])}`);
  if (!d) return `<div class="grid">${alert}${section('Diagnosis',
    run?.status === 'failed' ? empty('Investigation stopped', 'No diagnosis was produced. Retry the investigation, or open Investigation to see where it stopped.') :
      empty('No completed diagnosis', run ? 'The result will appear once the investigation finishes. Open Investigation to follow it.' :
        'Run an investigation to diagnose this alert.'))}</div>`;
  const s = d.confidence.score;
  return `<div class="grid"><div class="stack">
    ${d.outcome === 'inconclusive' ? section('Missing evidence', list(d.missingEvidence)) : ''}
    ${section(d.headline, (d.mechanism ? citations(d.mechanism.citations) : claim(d.mechanism)) + (d.causalChain.length ?
    `<ol class="chain">${d.causalChain.map(link => `<li>${claim(link)}</li>`).join('')}</ol>` : ''))}
    ${section('Detection and impact', `<div class="run-meta">${state(run.detection.verdict)}${state(run.detection.domain)}</div>
      ${claim(run.detection.rationale)}${claim(run.detection.impact)}`)}
    ${run.safety?.ignoredInstructions?.length ? section('Instructions ignored', '<p>Text inside the incident data tried to steer the investigation. It was treated as evidence only.</p>' +
    run.safety.ignoredInstructions.map(item => `<p>“${e(item.quote)}”</p>${citations([item])}`).join('')) : ''}
    </div><div class="stack">${section('Evidence confidence', `<p class="score"><strong>${e(s)}</strong>/100</p>
      ${scoreCells(s)}<p class="muted">Rubric score based on available evidence.</p>
      ${keys(d.confidence.factors.map(factor => [label(factor.code), String(factor.points)]))}`, pill(label(d.confidence.level), d.confidence.level === 'high' ? 'ok' : 'warn'))}${alert}</div></div>`;
}

function investigation(run, events, connection) {
  const phase = ['observe', 'investigate', 'diagnose', 'recommend', 'review'];
  const index = phase.indexOf(run?.stage);
  const hypotheses = events.findLast(event => event.type === 'hypothesis_updated')?.data.hypotheses ?? run?.hypotheses ?? [];
  const title = event => {
    const data = event.data ?? {};
    if (event.type === 'tool_called') return data.chosenBy === 'agent'
      ? 'Agent check · ' + label(data.tool) + (data.query ? ' “' + data.query + '”' : '') + (data.testing ? ' to test ' + data.testing : '')
      : 'Baseline read · ' + label(data.tool);
    if (event.type === 'tool_returned') return 'Read returned · ' + data.count + ' records · ' + label(data.status);
    if (event.type === 'evidence_added') return 'Evidence added · ' + data.source;
    if (event.type === 'stage_changed') return 'Stage · ' + label(data.stage);
    if (event.type === 'model_waiting') return (data.reason === 'service_unavailable' ? 'Gemini unavailable' : 'Gemini rate limit') + ' · Retrying in ' + Math.ceil(data.waitMs / 1000) + ' s';
    if (event.type === 'model_called') return (data.error ? 'Model request failed · ' : 'Model response · ') + label(data.purpose);
    if (event.type === 'instruction_ignored') return 'Ignored an instruction inside ' + data.evidenceId;
    if (event.type === 'claim_dropped') return data.reason ?? 'Claim removed';
    if (event.type === 'investigation_update') return data.message ?? 'Investigation update';
    return label(event.type);
  };
  const finished = Boolean(run?.diagnosis);
  const progress = i => {
    if (i < index || run?.status === 'decided') return ['completed', 'Done'];
    if (i > index) return ['', 'Waiting'];
    if (run.status === 'failed') return ['failed', 'Stopped'];
    return finished ? ['ready', 'Your turn'] : ['current', 'In progress'];
  };
  return section('Investigation progress', `<ol class="progress-list">${phase.map((item, i) => {
    const [tone, text] = progress(i);
    return `<li class="${tone}"${i === index ? ' aria-current="step"' : ''}><strong>${label(item)}</strong><span>${text}</span></li>`;
  }).join('')}</ol>`, connection ? pill(connection) : '') +
  `<div class="grid investigation-grid separated">
    ${section('Hypotheses', hypotheses.length ? (finished && hypotheses.length === 1 ?
    '<p class="muted">One explanation was recorded. This run contains no competing explanation.</p>' : '') +
    hypotheses.map(h => `<article class="hypothesis hypothesis-${e(h.status)}">
      ${state(h.status)}<h3>${e(h.statement)}</h3><p>${e(h.rationale)}</p>
      ${h.supporting?.length ? `<p class="refs"><span>Supporting</span>${citations(h.supporting)}</p>` : ''}
      ${h.contradicting?.length ? `<p class="refs"><span>Contradicting</span>${citations(h.contradicting)}</p>` : ''}</article>`).join('')
    : empty('No hypotheses recorded', 'Hypotheses appear as the agent evaluates evidence.'))}
    ${section('Activity', events.length ? activity(events, title)
    : empty('No activity yet', 'Run an investigation to see tool calls and results.'))}
  </div>`;
}

// Groups events by stage and folds each read, its result and its evidence into one step.
function activity(events, title) {
  const groups = [];
  const reads = new Map();
  let openRead = null;
  for (const event of events) {
    const data = event.data ?? {};
    if (event.type === 'stage_changed' || !groups.length) {
      groups.push({ name: event.type === 'stage_changed' ? label(data.stage) : 'Start', at: event.at, steps: [] });
      if (event.type === 'stage_changed') continue;
    }
    const { steps } = groups.at(-1);
    if (event.type === 'tool_returned' && reads.has(data.callId)) {
      const read = reads.get(data.callId);
      read.result = data.status === 'ok' ? data.count + (data.count === 1 ? ' record' : ' records') : label(data.status);
      if (openRead === read) openRead = null;
      continue;
    }
    if (event.type === 'evidence_added' && openRead) {
      openRead.evidence.push({ evidenceId: data.id });
      continue;
    }
    const step = { text: title(event), at: event.at, evidence: event.type === 'evidence_added' ? [{ evidenceId: data.id }] : [],
      tone: data.error || ['model_waiting', 'claim_dropped', 'instruction_ignored', 'run_failed'].includes(event.type) ? 'warn' :
        event.type === 'tool_called' ? (data.chosenBy === 'agent' ? 'agent' : 'read') : event.type === 'package_ready' ? 'done' : '' };
    if (event.type === 'tool_called') {
      reads.set(data.callId, step);
      openRead = step;
    }
    steps.push(step);
  }
  return `<ol class="activity">${groups.filter(group => group.steps.length || group === groups.at(-1)).map(group => `<li>
    <h3>${e(group.name)}<time>${e(time(group.at).slice(11))}</time></h3>
    <ol>${group.steps.map(step => `<li class="${step.tone}"><div>${e(step.text)}
      ${step.result ? `<span class="step-result">${e(step.result)}</span>` : ''}${citations(step.evidence)}</div>
      <time>${e(time(step.at).slice(11, 19))}</time></li>`).join('')}</ol></li>`).join('')}</ol>`;
}

function evidence(run, events, query) {
  const all = run?.evidence ?? events.filter(event => event.type === 'evidence_added').map(event => event.data);
  const items = all.filter(item => !query || [item.id, item.kind, item.source, item.excerpt].join(' ').toLowerCase().includes(query.toLowerCase()));
  return section('Retrieved evidence', `<form id="evidence-filter" class="filters">
    <label class="search">Search evidence<input name="query" type="search" value="${e(query)}" placeholder="Source, kind, evidence ID, or text"></label>
    <button class="button secondary">Search</button></form>` + (items.length ? items.map(item =>
    `<article class="evidence-item"><div class="evidence-row"><div><strong>${e(item.source)}</strong>
      <span class="row-meta">${e(item.locator)} / ${e(label(item.kind))} / ${e(time(item.at))}</span></div>
      ${citations([{ evidenceId: item.id }])}</div><p>${e(item.excerpt)}</p></article>`).join('') :
    empty('No matching records', 'Evidence becomes available as the agent reads its sources.'))) +
  (run?.sourceAvailability ? section('Source availability', keys(Object.entries(run.sourceAvailability).map(([key, value]) => [label(key), label(value)]))) : '');
}

function timeline(run) {
  const events = run?.timeline ?? [];
  const nodes = run?.dependencies?.nodes ?? [];
  const edges = run?.dependencies?.edges ?? [];
  return `<div class="grid">${section('Timeline', events.length ? `<ol class="chain">${events.map(item =>
    `<li><span class="row-meta">${e(time(item.at))} / ${e(label(item.kind))}</span><p>${e(item.label)}</p>
      ${citations([{ evidenceId: item.evidenceId }])}</li>`).join('')}</ol>` :
    empty('Timeline unavailable', 'No dated observations are available for this run.'))}
    ${section('Affected dependencies', nodes.length ?
    keys(nodes.map(node => [node.label, label(node.type)])) + (edges.length ? '<ol class="chain">' + edges.map(edge =>
      `<li><p>${e(edge.from)} → ${e(edge.to)}</p>${citations([{ evidenceId: edge.evidenceId }])}</li>`).join('') + '</ol>' : '')
    : empty('Dependency data unavailable', 'Provide lineage to show upstream and downstream relationships.'))}</div>`;
}

function recommendation(run) {
  const r = run?.recommendation;
  if (!r) return section('Proposed remediation', empty('No remediation proposed',
    run?.diagnosis?.outcome === 'inconclusive' ? 'Obtain the missing evidence before proposing a change.' : 'A proposal requires a grounded diagnosis.'));
  return section('Proposed remediation', claim(r.summary) + `<pre>${e(r.proposedChange)}</pre><p>${e(r.impact)}</p>`, pill(r.action === 'none' ? 'Workaround, no fix to apply' : 'Preview, not applied', 'ok')) +
    `<div class="number-grid separated">${section('Risks', list(r.risks))}${section('Validation', list(r.validation))}
    ${section('Rollback', list(r.rollback))}${section('Alternatives', list(r.alternatives))}</div>`;
}

function review(route, run) {
  const investigationLink = run ? `<a class="button secondary" href="${incidentLink(route.incidentId, run.runId, 'investigation')}">View investigation</a>` : '';
  if (!run?.diagnosis) {
    const failed = run?.status === 'failed';
    const stageName = { observe: 'evidence collection', investigate: 'investigation', diagnose: 'diagnosis', recommend: 'recommendation' }[run?.stage];
    const headline = failed ? 'Investigation stopped' : run ? 'Waiting for the investigation' : 'Run an investigation to start';
    const message = failed ? run.error?.message ?? 'The investigation ended before it could generate a package.'
      : run ? 'You can review the evidence and record a decision once this run publishes a package.'
        : 'The investigation collects evidence and prepares a package for an engineer to review.';
    return `<section class="review-brief${failed ? ' review-brief-failed' : ''}" aria-labelledby="review-status">
      <div class="review-brief-copy"><h2 id="review-status">${headline}</h2>
      <p${failed ? ' role="alert"' : ''}>${e(message)}</p>
      ${failed ? `<p>${stageName ? `The run stopped during ${stageName}. ` : ''}There is no package to review.</p>` : ''}
      <div class="actions">${!run || failed ? start(route.incidentId, failed ? 'Retry investigation' : 'Run investigation') : ''}
        ${investigationLink}</div></div>
      <ol class="review-steps" aria-label="Approval workflow">
        <li aria-current="step"><span>Investigation</span><strong>${failed ? 'Failed' : run ? e(label(run.status)) : 'Not started'}</strong></li>
        <li><span>Evidence package</span><strong>${failed ? 'Unavailable' : 'Waiting'}</strong></li>
        <li><span>Human decision</span><strong>Locked</strong></li>
      </ol>
    </section>`;
  }
  const r = run.review;
  const d = run.diagnosis;
  const proposal = run.recommendation;
  const links = ['package.json', 'package.md', 'trace.jsonl'].map(file =>
    `<a class="button secondary" href="/api/runs/${encodeURIComponent(run.runId)}/exports/${file}" download>${file}</a>`).join('');
  let decisionTitle;
  let action;
  if (r.decision) {
    decisionTitle = r.decision.decision === 'approved' && d.outcome === 'false_alarm' ? 'False alarm confirmed' : label(r.decision.decision);
    action = keys([['Reviewer', r.decision.reviewer], ['Recorded', time(r.decision.at)],
      ['Note', r.decision.note || '—'], ['Changes applied', '0']]) +
      (r.decision.decision === 'sent_back' ? `<div class="actions">${btn('Start follow-up', 'followup', 'primary')}</div>` : '');
  } else if (r.freshness !== 'fresh') {
    decisionTitle = 'Review paused';
    action = `<p>The evidence has changed. Start a new investigation to review the current evidence.</p>${start(route.incidentId, 'Investigate again')}`;
  } else {
    decisionTitle = 'Awaiting your decision';
    action = `<p>${r.eligible ? 'Approval records your decision and applies zero changes.' :
      'You can send this package back for more evidence or reject it.'}</p>
      <div class="review-actions">${r.eligible ? btn(approvalLabel(run), 'approved', 'primary') : ''}
      <div class="actions">${btn('Send back', 'sent_back')}${btn('Reject package', 'rejected', 'danger')}</div></div>`;
  }
  const staleNotice = r.decision && r.freshness !== 'fresh' ? '<p class="callout warn">The evidence has changed since this package was reviewed.</p>' : '';
  const refs = [d.mechanism, ...d.causalChain, proposal?.summary].flatMap(item => item?.citations ?? []).map(ref => ref.evidenceId);
  const cited = (run.evidence ?? []).filter(item => refs.includes(item.id));
  const citedPanel = cited.length ? `<section class="panel review-evidence"><div class="panel-head"><h2>Cited evidence</h2>
    <a class="button quiet" href="${incidentLink(route.incidentId, run.runId, 'evidence')}">All evidence</a></div>
    ${cited.map(item => `<article class="cited"><div>${citations([{ evidenceId: item.id }])}</div><div><strong>${e(item.source)}</strong>
      <p>${e(item.excerpt)}</p></div></article>`).join('')}</section>` : '';
  const checks = proposal ? `<section class="panel review-more"><h2>Before you decide</h2><div class="review-checks">
    <div><h3>Risks</h3>${list(proposal.risks)}</div><div><h3>Validation</h3>${list(proposal.validation)}</div>
    <div><h3>Rollback</h3>${list(proposal.rollback)}</div><div><h3>Alternatives</h3>${list(proposal.alternatives)}</div></div></section>` : '';
  const packageBody = proposal ? `<h2>${proposal.action === 'none' ? 'Proposed workaround' : 'Proposed change'}</h2>${claim(proposal.summary)}<pre>${e(proposal.proposedChange)}</pre>
    <h3>Expected impact</h3><p class="compact">${e(proposal.impact)}</p>` :
    `<h2>${d.missingEvidence.length ? 'Missing evidence' : 'Diagnosis'}</h2>${claim(d.mechanism)}
    ${d.missingEvidence.length ? list(d.missingEvidence) : ''}`;
  return `<section class="review-brief" aria-labelledby="review-package-title">
    <div class="review-brief-copy"><span class="review-version">Package v${e(r.packageVersion)}</span>
    <h2 id="review-package-title">${e(d.headline)}</h2><p>${e(label(d.outcome))}</p></div>
    <dl class="review-facts"><div><dt>Evidence confidence</dt><dd>${e(d.confidence.score)}/100</dd>${scoreCells(d.confidence.score)}</div>
    <div><dt>Evidence snapshot</dt><dd${r.freshness === 'fresh' ? '' : ' class="attention"'}>${e(label(r.freshness))}</dd></div></dl></section>
    <div class="review-layout"><div class="review-main"><section class="panel review-proposal">${packageBody}</section>${citedPanel}${checks}</div>
    <aside class="review-side" aria-label="Decision and downloads">
      <section class="panel review-decision"><h2>${e(decisionTitle)}</h2>${staleNotice}${action}</section>
      <section class="panel review-downloads"><h2>Package downloads</h2><div class="actions">${links}</div></section></aside></div>`;
}

export function reportView(report, filters) {
  const bars = (data, title) => {
    const rows = Object.entries(data ?? {});
    const max = Math.max(1, ...rows.map(([, count]) => count));
    return section(title, rows.length ? rows.map(([key, count]) => `<div class="bar-row">
      <span>${e(label(key))}</span>${meter(count, label(key), max)}<span>${e(number(count))}</span></div>`).join('')
      : empty('No data in this range', 'Change the report filters or run an investigation.'));
  };
  return head('Overall report', 'Review outcomes, decisions, and measured usage across investigations.') +
    `<form id="report-filters" class="filters">
      ${select('sourceMode', 'Source', [['', 'All'], ['live', 'Live'], ['replay', 'Replay']], filters.sourceMode)}
      <label>From (UTC)<input name="from" type="date" value="${e(filters.from)}"></label>
      <label>To (UTC)<input name="to" type="date" value="${e(filters.to)}"></label>
      <button class="button secondary">Apply filters</button></form>` +
    stats([['Incidents', number(report.incidents)], ['Investigation runs', number(report.runs)],
      ['Average duration', report.averageDurationMs != null ? (report.averageDurationMs / 1000).toFixed(1) + ' s' : '—'],
      ['Measured tokens', number(report.usage?.totalTokens)]]) +
    `<div class="number-grid">${section('Alert verdicts', columns(report.verdicts))}${section('Diagnostic outcomes', columns(report.outcomes))}
    ${bars(report.review, 'Review decisions')}${bars(report.sourceMode, 'Evidence provenance')}</div><div class="separated">` +
    section('Measured usage', keys(Object.entries(report.usage ?? {}).map(([key, value]) =>
      [label(key.replace(/[A-Z]/g, ch => ' ' + ch.toLowerCase())), number(value)]))) + '</div>';
}

export function sourcesView(health, report) {
  return head('Settings', 'Check which evidence sources are connected and how many model and tool requests investigations used.',
    btn('Refresh', 'refresh')) + `<div class="number-grid">
    ${section('Evidence sources', keys([
    ['Pipeline intake', health.connectors?.liveIntake ? 'Configured' : 'Setup needed'],
    ['Replay imports', 'Available'], ['SonarQube Cloud', label(health.connectors?.sonarqube)],
    ['Access to investigated systems', 'Read-only'],
  ]))}${section('Model and request usage', keys([
    ['Provider', health.provider], ['Model', health.model ?? 'Set GEMINI_MODEL'],
    ['Configured', health.modelReady ? 'Yes' : 'No'], ['Model calls', number(report.usage?.modelCalls)],
    ['Tool calls', number(report.usage?.toolCalls)], ['Total tokens', number(report.usage?.totalTokens)],
    ['Calls without token data', number(report.usage?.callsWithoutUsage)],
  ]))}</div><p class="usage-note">Usage totals help track API limits and document model and tool use for the hackathon. Per-run evidence and approval history are in the incident dashboards.</p>
  ${!health.modelReady ? '<p class="callout warn separated">Set GEMINI_API_KEY and GEMINI_MODEL in the backend environment to investigate an alert.</p>' : ''}`;
}
