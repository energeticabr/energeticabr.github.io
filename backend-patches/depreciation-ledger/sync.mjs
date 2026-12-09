import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEPRECIATION_REQUEST_LIST, DEPRECIATION_REQUEST_TITLE } from '../../apps/energetico-mobile/src/chat/asset-depreciation-sync.js';

const SCHEDULED = 'AGENDADA';
const PENDING = `or(equals(triggerBody()?['Title'], '${DEPRECIATION_REQUEST_TITLE}'), equals(triggerBody()?['Title'], '${SCHEDULED}'))`;
const TERMINAL = ['Succeeded', 'Failed', 'TimedOut', 'Skipped'];
const APPLICATION_FIELD = 'DEPRECIACAOAPLICACAO';
const ASSET = "items('Apply_to_each')";
const CURRENT_RESIDUAL = `float(replace(replace(string(${ASSET}?['VALORRESIDUAL']), '.', ''), ',', '.'))`;
const FINANCIAL_AMOUNT = "float(outputs('Create_item')?['body/field_9'])";

function protectAssetUpdate(actions, source) {
  const loop = actions.Apply_to_each.actions;
  const snapshotTag = `${ASSET}?['@odata.etag']`;
  const previousHistory = "body('Get_existing_history')?['value']";
  const previousResidual = `float(first(${previousHistory})?['VALOR_x0020_RESIDUAL'])`;
  const originalUpdate = loop.Update_item;
  const update = originalUpdate.inputs.parameters;
  const site = update.dataset.split('/_layouts/')[0];
  const originalCalculation = loop.Residual_after_financial.inputs.slice(1);

  // A previous attempt may already have created history before advancing the asset.
  loop.Get_existing_history.runAfter = { Ensure_financial_link: ['Succeeded'] };
  loop.Residual_after_financial.runAfter = { Get_existing_history: ['Succeeded'] };
  loop.Residual_after_financial.inputs = `@if(empty(${previousHistory}), ${originalCalculation}, ${previousResidual})`;
  loop.Create_depreciation_record.runAfter = { Compose_5: ['Succeeded'] };

  const recordedResidual = "outputs('Residual_after_financial')";
  const beforeDepreciation = `float(formatNumber(add(${recordedResidual}, ${FINANCIAL_AMOUNT}), '0.00', 'en-US'))`;
  const agreesWithHistory = `or(equals(${CURRENT_RESIDUAL}, ${recordedResidual}), equals(${CURRENT_RESIDUAL}, ${beforeDepreciation}))`;
  actions.Init_asset_conflicts = {
    type: 'InitializeVariable',
    inputs: { variables: [{ name: 'AssetConflicts', type: 'integer', value: 0 }] },
    runAfter: {},
  };
  actions.Apply_to_each.runAfter.Init_asset_conflicts = ['Succeeded'];
  loop.Update_item = {
    type: 'If',
    expression: `@and(not(empty(${snapshotTag})), not(equals(${snapshotTag}, '*')), or(empty(${previousHistory}), ${agreesWithHistory}))`,
    actions: {
      Write_asset_if_current: {
        type: 'OpenApiConnection',
        inputs: {
          host: { ...source.host, operationId: 'HttpRequest' },
          authentication: source.authentication,
          parameters: {
            dataset: site,
            'parameters/method': 'POST',
            'parameters/uri': `_api/web/lists(guid'${update.table}')/items(@{${ASSET}?['ID']})`,
            'parameters/headers': {
              Accept: 'application/json;odata=nometadata',
              'Content-Type': 'application/json;odata=nometadata',
              'X-HTTP-Method': 'MERGE',
              'IF-MATCH': `@${snapshotTag}`,
            },
            'parameters/body': JSON.stringify({
              DATADEPRECIA_x00c7__x00c3_O: "@{outputs('Compose_2')}",
              VALORRESIDUAL: "@{formatNumber(outputs('Residual_after_financial'), '0.00', 'pt-BR')}",
            }),
          },
        },
        runAfter: {},
      },
    },
    else: {
      actions: {
        Count_asset_conflict: {
          type: 'IncrementVariable',
          inputs: { name: 'AssetConflicts', value: 1 },
          runAfter: {},
        },
      },
    },
    runAfter: originalUpdate.runAfter,
  };

  const createFinancial = loop.Ensure_financial.actions.Create_new_financial;
  createFinancial.inputs.parameters[`item/${APPLICATION_FIELD}`] = 'PENDENTE';
  loop.Update_item.actions.Mark_financial_applied = {
    type: 'If',
    expression: `@equals(outputs('Create_item')?['body/${APPLICATION_FIELD}'], 'PENDENTE')`,
    actions: {
      Save_financial_application: {
        type: 'OpenApiConnection',
        inputs: {
          host: { ...source.host, operationId: 'PatchItem' },
          authentication: source.authentication,
          parameters: {
            dataset: createFinancial.inputs.parameters.dataset,
            table: createFinancial.inputs.parameters.table,
            id: "@int(outputs('Create_item')?['body/ID'])",
            [`item/${APPLICATION_FIELD}`]: 'APLICADA',
          },
        },
        runAfter: {},
      },
    },
    else: { actions: {} },
    runAfter: { Write_asset_if_current: ['Succeeded'] },
  };
}

function trackUnfinishedAssets(actions, failureReceipt) {
  const financialRead = actions.Get_linked_financial.inputs;
  const historyRead = actions.Apply_to_each.actions.Get_existing_history.inputs;
  const assetRead = actions.Get_items.inputs;
  const getPending = (top, runAfter) => ({
    type: 'OpenApiConnection',
    inputs: {
      ...financialRead,
      parameters: { ...financialRead.parameters, $filter: `${APPLICATION_FIELD} eq 'PENDENTE'`, $top: top },
    },
    runAfter,
  });
  actions.Get_pending_candidates = {
    ...getPending(5000, { Verify_assets_complete: ['Succeeded'] }),
    runtimeConfiguration: { paginationPolicy: { minimumItemCount: 5000 } },
  };
  actions.Verify_pending_complete = {
    type: 'If',
    expression: "@less(length(body('Get_pending_candidates')?['value']), 5000)",
    actions: {},
    else: {
      actions: {
        Save_pending_collection_failure: failureReceipt,
        Reject_truncated_pending: {
          type: 'Terminate',
          inputs: { runStatus: 'Failed', runError: { code: 'IncompletePendingCollection', message: 'Pending depreciation collection reached the page limit.' } },
          runAfter: { Save_pending_collection_failure: TERMINAL },
        },
      },
    },
    runAfter: { Get_pending_candidates: ['Succeeded'] },
  };
  const pending = "items('Reconcile_pending')";
  const pendingKey = `split(${pending}?['DEPRECIACAOCHAVE'], '|')`;
  const matchedHistory = "body('Read_pending_history')?['value']";
  const advanceDate = `addToTime(concat(first(${pendingKey}), '-01T03:00:00Z'), 1, 'Month')`;
  const actualDate = "body('Read_pending_asset')?['DATADEPRECIA_x00c7__x00c3_O']";
  const actualResidual = CURRENT_RESIDUAL.replace(ASSET, "body('Read_pending_asset')");
  const expectedResidual = `float(first(${matchedHistory})?['VALOR_x0020_RESIDUAL'])`;
  const read = (inputs, operationId, parameters, runAfter) => ({
    type: 'OpenApiConnection',
    inputs: {
      ...inputs,
      host: { ...inputs.host, operationId },
      parameters: { dataset: inputs.parameters.dataset, table: inputs.parameters.table, ...parameters },
    },
    runAfter,
  });

  // The update may have committed even when the last connector call did not return.
  actions.Reconcile_pending = {
    type: 'Foreach',
    foreach: "@body('Get_pending_candidates')?['value']",
    runtimeConfiguration: { concurrency: { repetitions: 1 } },
    actions: {
      Read_pending_history: read(historyRead, 'GetItems', { $filter: `IDLANCAMENTO eq @{${pending}?['ID']}`, $top: 2 }, {}),
      Read_pending_asset: read(assetRead, 'GetItem', { id: `@int(last(${pendingKey}))` }, {}),
      Confirm_applied_asset: {
        type: 'If',
        expression: `@if(and(equals(length(${matchedHistory}), 1), not(empty(${actualDate}))), and(equals(ticks(${actualDate}), ticks(${advanceDate})), equals(${actualResidual}, ${expectedResidual})), false)`,
        actions: {
          Recover_application_receipt: read(financialRead, 'PatchItem', {
            id: `@int(${pending}?['ID'])`,
            [`item/${APPLICATION_FIELD}`]: 'APLICADA',
          }, {}),
        },
        else: { actions: {} },
        runAfter: { Read_pending_history: ['Succeeded'], Read_pending_asset: ['Succeeded'] },
      },
    },
    runAfter: { Verify_pending_complete: ['Succeeded'] },
  };
  actions.Get_pending_financial = {
    ...getPending(5000, { Reconcile_pending: ['Succeeded', 'Failed', 'TimedOut'] }),
    runtimeConfiguration: { paginationPolicy: { minimumItemCount: 5000 } },
  };
  actions.Previous_pending = {
    type: 'Query',
    inputs: {
      from: "@body('Get_pending_financial')?['value']",
      where: "@not(startsWith(item()?['DEPRECIACAOCHAVE'], concat(outputs('Month_key'), '|')))",
    },
    runAfter: { Get_pending_financial: ['Succeeded'] },
  };
  actions.Previous_pending_assets = {
    type: 'Select',
    inputs: { from: "@body('Previous_pending')", select: "@last(split(item()?['DEPRECIACAOCHAVE'], '|'))" },
    runAfter: { Previous_pending: ['Succeeded'] },
  };
  const eligible = actions.Eligible_assets;
  eligible.runAfter = { Previous_pending_assets: ['Succeeded'] };
  eligible.inputs.where = `@and(not(contains(body('Previous_pending_assets'), string(item()?['ID']))), ${eligible.inputs.where.slice(1)})`;

  // An edited asset can fall outside the next eligibility filter while its prior write is incomplete.
  actions.Get_unapplied_financial = getPending(1, { Condition_1: TERMINAL, Apply_to_each: TERMINAL });
}

export function buildDepreciationSync(definition, nextMonthlyStart, list = DEPRECIATION_REQUEST_LIST) {
  const recurrence = definition?.triggers?.Recurrence;
  const source = definition?.actions?.Get_items?.inputs;
  if (recurrence?.recurrence?.frequency !== 'Month' || recurrence.runtimeConfiguration?.concurrency?.runs !== 1
    || !definition.actions?.Eligible_assets || !definition.actions?.Finalize_order
    || source?.host?.operationId !== 'GetItems') throw new Error('Expected the active monthly depreciation definition.');
  if (!/^\d{4}-\d{2}-01T07:00:00$/.test(nextMonthlyStart) || !/^[0-9a-f-]{36}$/i.test(list)) {
    throw new Error('Invalid depreciation queue or monthly schedule.');
  }

  const connector = (operationId, fields = {}) => ({
    host: { ...source.host, operationId },
    authentication: source.authentication,
    parameters: { dataset: source.parameters.dataset, table: list, ...fields },
  });
  const requestId = "@int(triggerBody()?['ID'])";
  const mark = (title, runAfter = {}) => ({
    type: 'OpenApiConnection',
    inputs: connector('PatchItem', { id: requestId, 'item/Title': title }),
    runAfter,
  });

  const worker = structuredClone(definition);
  worker.triggers = {
    When_request_created: {
      type: 'OpenApiConnection',
      inputs: connector('GetOnNewItems'),
      recurrence: { frequency: 'Minute', interval: 1 },
      splitOn: "@triggerOutputs()?['body/value']",
      conditions: [{ expression: `@${PENDING}` }],
      runtimeConfiguration: { concurrency: { runs: 1, maximumWaitingRuns: 100 } },
    },
  };
  const actions = worker.actions;
  actions.Get_request = { type: 'OpenApiConnection', inputs: connector('GetItem', { id: requestId }), runAfter: {} };
  actions.Ignore_processed_request = {
    type: 'If',
    expression: `@not(${PENDING.replaceAll('triggerBody()', "body('Get_request')")})`,
    actions: { Already_processed: { type: 'Terminate', inputs: { runStatus: 'Succeeded' }, runAfter: {} } },
    else: { actions: {} },
    runAfter: { Get_request: ['Succeeded'] },
  };
  actions.Month_key.runAfter = { Ignore_processed_request: ['Succeeded'] };
  actions.Month_key.inputs = "@formatDateTime(convertTimeZone(body('Get_request')?['Created'], 'UTC', 'E. South America Standard Time'), 'yyyy-MM')";
  actions.Eligibility_cutoff = {
    type: 'Compose',
    inputs: `@if(equals(triggerBody()?['Title'], '${SCHEDULED}'), outputs('Month_date'), body('Get_request')?['Created'])`,
    runAfter: { Next_month: ['Succeeded'] },
  };
  actions.Get_items.runAfter = { Eligibility_cutoff: ['Succeeded'] };
  actions.Get_items.inputs.parameters.$filter = "DEPRECIAR eq 'SIM' and DATADEPRECIA_x00c7__x00c3_O le '@{outputs('Eligibility_cutoff')}'";
  protectAssetUpdate(actions, source);
  trackUnfinishedAssets(actions, mark('FALHOU'));
  actions.Classify_result = {
    type: 'Compose',
    inputs: "@if(and(equals(actions('Condition_1')?['status'], 'Succeeded'), equals(actions('Apply_to_each')?['status'], 'Succeeded'), equals(variables('AssetConflicts'), 0), equals(actions('Get_unapplied_financial')?['status'], 'Succeeded'), empty(body('Get_unapplied_financial')?['value'])), if(empty(body('Eligible_assets')), 'SEM_ITENS', 'CONCLUIDA'), 'FALHOU')",
    runAfter: { Get_unapplied_financial: TERMINAL },
  };
  actions.Save_receipt = mark("@outputs('Classify_result')", { Classify_result: ['Succeeded'] });
  actions.Fail_incomplete_run = {
    type: 'If',
    expression: "@equals(outputs('Classify_result'), 'FALHOU')",
    actions: {
      Report_incomplete_depreciation: {
        type: 'Terminate',
        inputs: { runStatus: 'Failed', runError: { code: 'DepreciationIncomplete', message: 'Depreciation did not finish for every eligible asset.' } },
        runAfter: {},
      },
    },
    else: { actions: {} },
    runAfter: { Save_receipt: ['Succeeded'] },
  };
  for (const [check, terminate] of [
    ['Verify_assets_complete', 'Reject_truncated_assets'],
    ['Verify_linked_complete', 'Reject_truncated_financial'],
  ]) {
    const rejected = actions[check].else.actions;
    const receipt = `Save_${terminate}_receipt`;
    rejected[receipt] = mark('FALHOU');
    rejected[terminate].runAfter = { [receipt]: TERMINAL };
  }

  const scheduledTrigger = structuredClone(recurrence);
  delete scheduledTrigger.evaluatedRecurrence;
  scheduledTrigger.recurrence.startTime = nextMonthlyStart;
  const scheduler = {
    $schema: definition.$schema,
    contentVersion: definition.contentVersion,
    parameters: structuredClone(definition.parameters),
    triggers: { Recurrence: scheduledTrigger },
    actions: {
      Queue_monthly_run: {
        type: 'OpenApiConnection',
        inputs: connector('PostItem', { 'item/Title': SCHEDULED }),
        runAfter: {},
      },
    },
    outputs: {},
  };
  return { worker, scheduler };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, workerPath, schedulerPath, nextMonthlyStart] = process.argv.slice(2);
  const flow = JSON.parse(readFileSync(input, 'utf8').replace(/^\uFEFF/, ''));
  const { worker, scheduler } = buildDepreciationSync(flow.properties.definition, nextMonthlyStart);
  writeFileSync(workerPath, JSON.stringify(worker, null, 2));
  writeFileSync(schedulerPath, JSON.stringify(scheduler, null, 2));
}
