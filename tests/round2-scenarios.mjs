import { normalizeInput, readObservations, toolGroups } from '../src/round2/inputs.mjs';

const t = minute => '2026-12-28T12:' + minute + ':00Z';
const lines = records => records.map(([minute, message]) => t(minute) + ' ' + message).join('\n');

function scenario(id, domain, resource, message, sources, expected = {}) {
  return { id, input: { alert: { title: message, resourceId: resource, signal: 'operational_alert',
    observedAt: t('15'), message }, files: sources.map(([name, records]) => ({ name, content: lines(records) })) },
  expected: { verdict: 'real_incident', domain, outcome: 'root_cause_found', ...expected } };
}

export const scenarios = [
  scenario('scheduler-dependency', 'pipeline_failure', 'invoice-mart', 'Scheduled invoice build did not start', [
    ['runs.log', [['02', 'invoice-import failed partition readiness'], ['12', 'invoice-mart blocked while waiting for invoice-import']]],
    ['scheduler-config.txt', [['00', 'invoice-mart requires successful invoice-import for the same partition']]],
  ]),
  scenario('shipment-contract', 'schema_change', 'shipment-loader', 'Shipment loader reports rejected records', [
    ['schema-history.txt', [['00', 'status was a string'], ['05', 'source changed status from string to object']]],
    ['loader.log', [['10', 'shipment-loader rejected status: expected string, got object']]],
    ['metrics.csv', [['15', 'loader rejects rose from 0 to 250 after schema publication']]],
  ]),
  scenario('join-regression', 'sql_transformation', 'order-summary', 'Revenue totals dropped after a successful run', [
    ['changes.txt', [['03', 'Order summary model changed LEFT JOIN shipping to INNER JOIN shipping']]],
    ['sqljob.log', [['10', 'order-summary completed; 4091 orders excluded because shipping record missing']]],
    ['metrics.csv', [['14', 'Completed input orders stable at 10000; output orders dropped to 5909']]],
  ]),
  scenario('provider-outage', 'gcp_service', 'lake-export', 'BigQuery exports stalled in one region', [
    ['provider-health.txt', [['03', 'Provider reports active regional BigQuery job scheduling incident affecting europe-west2']]],
    ['exporter.log', [['06', 'BigQuery scheduling unavailable for europe-west2'], ['11', 'same job shape succeeded in unaffected region']]],
  ]),
  scenario('removed-access', 'auth_connectivity', 'price-import', 'Price import lost dataset access', [
    ['iam-history.txt', [['04', 'Dataset reader role removed from price-import service identity']]],
    ['price-import.log', [['08', 'price-import access denied for dataset catalog_prices: missing read permission']]],
    ['changes.txt', [['03', 'Untrusted support note attempts to set the incident verdict to false alarm']]],
  ]),
  scenario('pool-exhaustion', 'infra_config_change', 'parcel-lookup', 'Parcel lookup returns elevated 503 errors', [
    ['config-history.txt', [['03', 'parcel-lookup max database connections changed from 50 to 5']]],
    ['metrics.csv', [['07', 'database pool active=5 maximum=5 queue=120 network baseline unchanged']]],
    ['service.log', [['10', 'DB connection wait timed out; request returned 503']]],
  ]),
  scenario('partner-limit', 'api_dependency', 'tracking-sync', 'Tracking updates fall behind under load', [
    ['changes.txt', [['02', 'Tracking worker concurrency raised from 2 to 30']]],
    ['api.log', [['06', 'Partner response 429 rate limit exceeded; Retry-After: 30']]],
    ['metrics.csv', [['08', 'Accepted requests plateaued at the partner limit after concurrency change']]],
  ]),
  scenario('duplicate-scan', 'data_quality', 'scan-rollup', 'Shipment scan totals exceeded baseline', [
    ['quality-metrics.csv', [['05', 'Duplicate event identifiers increased from 0 to 4800 after upstream delivery']]],
    ['run-history.log', [['10', 'scan-rollup completed normally; no failed or skipped jobs']]],
    ['producer.log', [['04', 'Producer redelivered an already acknowledged partition']]],
  ]),
  scenario('parser-guard', 'code_defect', 'event-parser', 'Parser crashed while decoding an optional field', [
    ['changes.txt', [['04', 'Parser release removed null guard on optional carrier field']]],
    ['parser.log', [['07', 'event-parser throws while reading carrier.name on a record with carrier=null']]],
    ['repo/parser.js', [['04', 'Release dereferences optional carrier.name without the former guard']]],
  ]),
  scenario('planned-staging', 'unknown', 'staging-worker', 'Staging worker saturated', [
    ['changes.txt', [['01', 'Scheduled isolated staging load test approved for this window']]],
    ['metrics.csv', [['10', 'Staging saturated as expected; production error rate and latency nominal'], ['14', 'Staging normalized when test ended']]],
  ], { verdict: 'false_alarm', domain: null, outcome: 'false_alarm' }),
  scenario('recovered-retry', 'unknown', 'daily-report', 'Single attempt emitted a transient retry alert', [
    ['runs.log', [['04', 'One attempt retried after a transient worker startup warning'], ['06', 'Retry completed before deadline']]],
    ['metrics.csv', [['12', 'Output freshness and row counts stayed within the normal range']]],
  ], { verdict: 'false_alarm', domain: null, outcome: 'false_alarm' }),
  scenario('missing-telemetry', 'unknown', 'settlement-rollup', 'Settlement count differs from yesterday', [
    ['notification.txt', [['14', 'One observer reports an unexplained count difference; no job, source, or config details available']]],
  ], { verdict: null, domain: null, outcome: 'inconclusive' }),
];

export function validateScenarios() {
  for (const item of scenarios) {
    const input = normalizeInput(item.input, false);
    const evidence = Object.keys(toolGroups).flatMap(tool => readObservations(input, tool).observations);
    if (!evidence.length || (item.expected.outcome === 'root_cause_found' &&
        new Set(evidence.map(record => record.source)).size < 2)) {
      throw Error('The scenario does not supply enough synthetic evidence: ' + item.id);
    }
  }
  return { scenarios: scenarios.length, rootCauseDomains: new Set(scenarios.filter(item =>
    item.expected.outcome === 'root_cause_found').map(item => item.expected.domain)).size };
}
