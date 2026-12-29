import DOMPurify from '/vendor/dompurify.mjs';
import { api, sampleIncident } from './api.js';
import { approvalLabel, e, inbox, incidentLink, incidentView, label, reportView, sourcesView, tabs, time, workflowPicker } from './views.js';

const content = document.querySelector('#content');
const modal = document.querySelector('#modal');
const drawer = document.querySelector('#drawer');
const notice = document.querySelector('#notice');
const pageSize = 50;
let route;
let current = {};
let controller;
let eventSource;
let events = [];
let connection = '';
let repaintTimer;
let noticeTimer;
let evidenceRequest = 0;
let drawerOpener;
let modalOpener;
let offset = 0;
let filters = {};
let reportFilters = {};
let evidenceQuery = '';
let busy = false;
let activeIncident = null;

function readRoute() {
  const [pathname, query] = location.hash.slice(1).split('?');
  const parts = pathname.split('/').filter(Boolean);
  const [, incidentId, runId, tab] = parts;
  const knownTab = value => tabs.some(([id]) => id === value) ? value : 'overview';
  if (parts[0] === 'incident' && /^inc-[a-f0-9-]{36}$/.test(incidentId ?? '')) {
    const item = new URLSearchParams(query).get('evidence');
    return { view: 'incident', incidentId, runId: /^run-[a-f0-9-]{36}$/.test(runId ?? '') ? runId : null,
      tab: knownTab(tab), evidenceId: /^E\d+$/.test(item ?? '') ? item : null };
  }
  if (parts[0] === 'work') return { view: 'workflow', tab: knownTab(parts[1]) };
  return { view: parts[0] === 'sources' ? 'settings' :
    ['report', 'settings'].includes(parts[0]) ? parts[0] : 'inbox' };
}

function inform(message) {
  notice.textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.textContent = ''; }, 5500);
}

function safeFragment(html) {
  return DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    USE_PROFILES: { html: true },
    FORBID_ATTR: ['style'],
    ALLOW_ARIA_ATTR: true,
    ALLOW_DATA_ATTR: true,
  });
}

function render() {
  let html;
  switch (route.view) {
    case 'incident': html = incidentView(route, current.incident, current.run, current.runs, events, connection, evidenceQuery); break;
    case 'workflow': html = workflowPicker(route.tab, current.incidents); break;
    case 'report': html = reportView(current.report, reportFilters); break;
    case 'settings': html = sourcesView(current.health, current.report); break;
    default: html = inbox({ ...current, filters, offset, pageSize });
  }
  content.replaceChildren(safeFragment(html));
}

function subscribe(run, signal) {
  eventSource = new EventSource(api.events(run.runId));
  eventSource.onopen = () => {
    if (signal.aborted) return;
    connection = 'Connected';
    scheduleRender(signal);
  };
  eventSource.onerror = () => {
    if (signal.aborted) return;
    connection = 'Reconnecting';
    scheduleRender(signal);
  };
  eventSource.onmessage = async message => {
    if (signal.aborted) return;
    let event;
    try {
      event = JSON.parse(message.data);
    } catch {
      return;
    }
    if (event.seq <= (events.at(-1)?.seq ?? 0)) return;
    events.push(event);
    if (['package_ready', 'run_failed', 'decision_recorded'].includes(event.type)) {
      try {
        const updated = await api.run(run.runId, signal);
        if (!signal.aborted) current.run = updated;
      } catch (error) {
        if (!signal.aborted) inform(error.message);
      }
    } else if (event.type === 'stage_changed' && ['queued', 'running'].includes(current.run.status)) {
      current.run.stage = event.data.stage;
      current.run.status = 'running';
    }
    scheduleRender(signal);
  };
}

function scheduleRender(signal) {
  if (repaintTimer) return;
  repaintTimer = setTimeout(() => {
    repaintTimer = null;
    if (signal && !signal.aborted) {
      if (content.contains(document.activeElement) && ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
        scheduleRender(signal);
      } else {
        render();
      }
    }
  }, 160);
}

function updateNavigation() {
  const workflowTitle = tabs.find(([id]) => id === route.tab)?.[1];
  document.querySelector('#breadcrumb').textContent = workflowTitle ?? {
    inbox: 'Inbox', report: 'Overall report', settings: 'Settings',
  }[route.view];
  for (const link of document.querySelectorAll('[data-nav]')) {
    if (link.dataset.nav === route.view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  for (const link of document.querySelectorAll('[data-workflow]')) {
    const tab = link.dataset.workflow;
    link.href = activeIncident ? incidentLink(activeIncident.id, activeIncident.run, tab) : '#/work/' + tab;
    if (route.tab === tab) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

async function load() {
  route = readRoute();
  if (route.view === 'incident') activeIncident = { id: route.incidentId, run: route.runId };
  controller?.abort();
  eventSource?.close();
  clearTimeout(repaintTimer);
  repaintTimer = null;
  controller = new AbortController();
  const { signal } = controller;
  const view = route.view;
  events = [];
  connection = '';
  updateNavigation();
  content.replaceChildren(safeFragment('<div class="panel" role="status">Loading workspace…</div>'));
  if (drawer.open && !route.evidenceId) drawer.close();
  try {
    if (view === 'incident') {
      const id = route.runId;
      const [{ incident }, history, run] = await Promise.all([
        api.incident(route.incidentId, signal),
        api.incidentRuns(route.incidentId, signal),
        id ? api.run(id, signal) : null,
      ]);
      if (run && run.incidentId !== incident.incidentId) throw Error('This run belongs to a different incident.');
      if (signal.aborted) return;
      current = { incident, run, runs: history.runs };
      render();
      if (run) subscribe(run, signal);
      if (route.evidenceId && run) void showEvidence(route.evidenceId);
    } else if (view === 'workflow') {
      const result = await api.incidents({ limit: 100 }, signal);
      if (signal.aborted) return;
      current = result;
      render();
    } else if (view === 'report') {
      const query = new URLSearchParams();
      if (reportFilters.sourceMode) query.set('sourceMode', reportFilters.sourceMode);
      if (reportFilters.from) query.set('from', reportFilters.from + 'T00:00:00.000Z');
      if (reportFilters.to) query.set('to', reportFilters.to + 'T23:59:59.999Z');
      const report = await api.report(query, signal);
      if (signal.aborted) return;
      current = { report };
      render();
    } else if (view === 'settings') {
      const [health, report] = await Promise.all([api.health(signal), api.report(undefined, signal)]);
      if (signal.aborted) return;
      current = { health, report };
      render();
    } else {
      const query = new URLSearchParams({ ...filters, offset, limit: pageSize });
      const [items, health, report] = await Promise.all([
        api.incidents(query, signal),
        api.health(signal), api.report(undefined, signal),
      ]);
      if (signal.aborted) return;
      current = { ...items, health, report };
      render();
    }
  } catch (error) {
    if (signal.aborted) return;
    content.replaceChildren(safeFragment(`<section class="panel"><h1>Workspace unavailable</h1><p class="callout bad" role="alert">
      ${e(error.message)}</p><button class="button secondary" data-action="refresh">Try again</button></section>`));
  }
}

async function showEvidence(id) {
  if (!current.run) return;
  const mine = ++evidenceRequest;
  drawer.replaceChildren(safeFragment(`<div class="panel-head"><h2 id="evidence-title">Evidence ${e(id)}</h2>
    <button class="button secondary" data-action="close-drawer">Close</button></div><p role="status">Loading evidence…</p>`));
  if (!drawer.open) drawer.showModal();
  try {
    const record = await api.evidence(current.run.runId, id);
    if (mine !== evidenceRequest || !drawer.open) return;
    drawer.querySelector('p').replaceWith(safeFragment(`<p><strong>${e(record.source)}</strong>
      <span class="row-meta">${e(record.locator)} / ${e(label(record.kind))} / ${e(time(record.at))}</span></p>
      <pre data-excerpt>${e(record.excerpt)}</pre>
      <p class="row-meta">Source revision ${e(record.revision ?? 'unverified')}</p>
      <button class="button secondary" data-action="copy">Copy excerpt</button>`));
  } catch (error) {
    if (mine === evidenceRequest && drawer.open) drawer.querySelector('p').textContent = error.message;
  }
}

function openModal(html, opener) {
  modalOpener = opener;
  modal.replaceChildren(safeFragment(html));
  modal.showModal();
}

function addIncident(opener) {
  openModal(`<form id="incident-form">
    <h2 id="modal-title">Add incident</h2><p class="muted">Import a replay using text, a set of evidence files, or both.</p>
    <label>Incident title<input name="incidentTitle" maxlength="200" placeholder="Warehouse table missed its refresh"></label>
    <label>Alert or evidence text<textarea name="text"></textarea></label>
    <label>Evidence files<input name="files" type="file" multiple accept=".txt,.log,.json,.jsonl,.ndjson,.csv,.yaml,.yml,.sql,.md,.js,.ts,.py,.java"></label>
    <p class="form-error" role="alert"></p><div class="actions"><button type="button" class="button secondary" data-action="cancel">Cancel</button>
    <button class="button primary">Import replay</button></div></form>`, opener);
}

function openDecision(decision, opener) {
  const { run } = current;
  const title = { approved: approvalLabel(run), rejected: 'Reject package', sent_back: 'Send package back' }[decision];
  if (!run?.review || run.review.freshness !== 'fresh' || run.review.decision ||
      (decision === 'approved' && !run.review.eligible)) return;
  openModal(`<form id="decision-form" data-decision="${e(decision)}">
    <h2 id="modal-title">${title}</h2>
    <p class="callout">Package v${e(run.review.packageVersion)}. This records your decision and applies zero changes.</p>
    <label>Reviewer name<input name="reviewer" required maxlength="120" autocomplete="name"></label>
    <label>${decision === 'approved' ? 'Note (optional)' : 'Reason or requested evidence'}
      <textarea name="note" maxlength="2000" ${decision === 'approved' ? '' : 'required'}></textarea></label>
    <p class="form-error" role="alert"></p><div class="actions">
    <button type="button" class="button secondary" data-action="cancel">Cancel</button>
    <button class="button ${decision === 'rejected' ? 'danger' : 'primary'}">${title}</button></div></form>`, opener);
}

async function startRun(id, parentRunId) {
  const { runId } = await api.startRun(id, parentRunId ? { parentRunId } : {});
  location.hash = incidentLink(id, runId, 'investigation');
}

async function importIncident(input) {
  const { incident } = await api.importIncident(input);
  location.hash = incidentLink(incident.incidentId, null);
  inform('Replay incident imported.');
}

async function refreshRun() {
  const runId = current.run?.runId;
  if (!runId) return;
  const run = await api.run(runId);
  if (current.run?.runId === runId) {
    current.run = run;
    render();
  }
}

document.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target;
  const data = new FormData(form);
  if (form.id === 'inbox-filters') {
    filters = Object.fromEntries(data);
    offset = 0;
    await load();
    return;
  }
  if (form.id === 'evidence-filter') {
    evidenceQuery = String(data.get('query') ?? '');
    render();
    return;
  }
  if (form.id === 'report-filters') {
    reportFilters = Object.fromEntries(data);
    await load();
    return;
  }
  if (!['incident-form', 'decision-form'].includes(form.id) || busy) return;
  busy = true;
  const button = form.querySelector('button:not([type])');
  button.disabled = true;
  const errorBox = form.querySelector('.form-error');
  errorBox.textContent = '';
  try {
    if (form.id === 'incident-form') {
      const selected = data.getAll('files').filter(file => file.name);
      if (selected.some(file => file.size > 2 * 1024 * 1024) ||
          selected.reduce((total, file) => total + file.size, 0) > 9 * 1024 * 1024) {
        throw Error('Choose text files under 2 MB each and under 9 MB combined.');
      }
      if (!selected.length && !String(data.get('text')).trim()) throw Error('Add alert text or select an evidence file.');
      const files = await Promise.all(selected.map(async file => ({ name: file.name, content: await file.text() })));
      await importIncident({ title: data.get('incidentTitle') || undefined, text: data.get('text'), files });
      modal.close();
    } else {
      const { run } = current;
      await api.reviewSession();
      await api.decide(run.runId, {
        decision: form.dataset.decision, reviewer: data.get('reviewer'), note: data.get('note'),
        packageVersion: run.review.packageVersion, fingerprint: run.review.fingerprint,
      });
      modal.close();
      inform('Human decision recorded. No changes applied.');
      await refreshRun();
    }
  } catch (error) {
    if (error.status === 409 && form.id === 'decision-form') await refreshRun().catch(() => {});
    if (modal.open) errorBox.textContent = error.message;
    else inform(error.message);
  } finally {
    busy = false;
    button.disabled = false;
  }
});

document.addEventListener('click', async event => {
  const skip = event.target.closest('.skip');
  if (skip) {
    event.preventDefault();
    content.focus();
    return;
  }
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.evidence && current.run) {
    drawerOpener = button;
    const hash = location.hash.split('?')[0];
    history.replaceState(null, '', hash + '?evidence=' + encodeURIComponent(button.dataset.evidence));
    await showEvidence(button.dataset.evidence);
    return;
  }
  const action = button.dataset.action;
  if (action === 'cancel') return modal.close();
  if (action === 'close-drawer') return drawer.close();
  if (action === 'add') return addIncident(button);
  if (['approved', 'rejected', 'sent_back'].includes(action)) return openDecision(action, button);
  if (!action || busy) return;
  busy = true;
  button.disabled = true;
  try {
    if (action === 'sample') await importIncident(sampleIncident);
    if (action === 'start') await startRun(button.dataset.id);
    if (action === 'followup') await startRun(current.run.incidentId, current.run.runId);
    if (action === 'previous' || action === 'next') {
      offset += action === 'next' ? pageSize : -pageSize;
      await load();
    }
    if (action === 'refresh') await load();
    if (action === 'copy') {
      await navigator.clipboard.writeText(drawer.querySelector('[data-excerpt]').textContent);
      inform('Masked excerpt copied.');
    }
  } catch (error) {
    inform(error.message);
  } finally {
    busy = false;
    button.disabled = false;
  }
});

document.addEventListener('change', event => {
  if (event.target.id !== 'run-select') return;
  location.hash = incidentLink(route.incidentId, event.target.value, route.tab);
});

drawer.addEventListener('close', () => {
  evidenceRequest++;
  if (location.hash.includes('?evidence=')) history.replaceState(null, '', location.hash.split('?')[0]);
  (drawerOpener?.isConnected ? drawerOpener : content).focus();
});
modal.addEventListener('close', () => {
  (modalOpener?.isConnected ? modalOpener : content).focus();
});
window.addEventListener('hashchange', () => {
  evidenceQuery = '';
  void load();
});
void load();
