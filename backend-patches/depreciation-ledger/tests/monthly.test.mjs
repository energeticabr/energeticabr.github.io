import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const live=JSON.parse(fs.readFileSync(new URL('./fixtures/monthly-before.json',import.meta.url),'utf8').replace(/^\uFEFF/,''));
const moduleUrl=new URL('../monthly.mjs',import.meta.url);
async function build(){const {buildMonthly}=await import(moduleUrl);return buildMonthly(live,{startTime:'2026-12-01T07:00:00'});}
test('recurs monthly on the first at Sao Paulo 07:00, serial and guarded',async()=>{
 const d=await build(),t=d.triggers.Recurrence;
 assert.equal(t.recurrence.frequency,'Month');assert.equal(t.recurrence.startTime,'2026-12-01T07:00:00');
 assert.equal(t.recurrence.timeZone,'E. South America Standard Time');assert.equal(t.runtimeConfiguration.concurrency.runs,1);
 assert.match(t.conditions[0].expression,/01/);
});
test('all financial entries share the monthly order independent of supplier and branch',async()=>{
 const d=await build(),a=d.actions.Apply_to_each.actions;
 assert.equal(a.Ensure_financial.actions.Create_new_financial.inputs.parameters['item/AGRUPAR'],"@string(variables('MonthlyOrderId'))");
 assert.equal(d.actions.Condition_2.actions.Ensure_order.actions.Create_monthly_order.inputs.parameters['item/DEPRECIACAOCHAVE'],"@outputs('Month_key')");
 assert.ok(!JSON.stringify(d).includes('AgruparPorFilial'));
});
test('no order without positive eligible assets, initial and final totals serialized in pt-BR',async()=>{
 const d=await build();assert.match(JSON.stringify(d.actions.Eligible_assets),/greater/);
 assert.match(d.actions.Condition_2.actions.Ensure_order.actions.Create_monthly_order.inputs.parameters['item/VALORTOTAL'],/pt-BR/);
 assert.match(d.actions.Finalize_order.actions.Update_monthly_order.inputs.parameters['item/VALORTOTAL'],/pt-BR/);
 assert.match(d.actions.Finalize_order.actions.Update_monthly_order.inputs.parameters['item/FILIAL'],/DIVERSAS/);
});
test('overdue assets advance to the next current month and use current competence',async()=>{
 const a=(await build()).actions.Apply_to_each.actions;
 assert.equal(a.Compose_2.inputs,"@outputs('Next_month')");
 assert.equal(a.Ensure_financial.actions.Create_new_financial.inputs.parameters['item/field_3'],"@outputs('Month_date')");
 assert.equal(a.Ensure_financial.actions.Create_new_financial.inputs.parameters['item/field_4'],"@outputs('Month_date')");
 assert.equal(a.Ensure_financial.actions.Create_new_financial.inputs.parameters['item/field_14'],'DEPRECIAÇÃO E AMORTIZAÇÃO');
 assert.match(a.Ensure_financial.actions.Create_new_financial.inputs.parameters['item/DEPRECIACAOCHAVE'],/Month_key/);
});
test('financial and history creations are deduplicated and do not retry blind POSTs',async()=>{
 const a=(await build()).actions.Apply_to_each.actions;
 assert.match(a.Get_items_1.inputs.parameters.$filter,/DEPRECIACAOCHAVE/);
 assert.equal(a.Ensure_financial.actions.Create_new_financial.inputs.retryPolicy.type,'none');
 assert.match(a.Get_existing_history.inputs.parameters.$filter,/IDLANCAMENTO/);
 assert.equal(a.Create_depreciation_record.type,'If');
 assert.deepEqual(a.Update_item.runAfter,{Create_depreciation_record:['Succeeded']});
});
test('final total includes all linked records even after a partial failure',async()=>{
 const d=await build();assert.ok(d.actions.Get_linked_financial.runAfter.Apply_to_each.includes('Failed'));
 assert.match(d.actions.Get_linked_financial.inputs.parameters.$filter,/AGRUPAR/);
 assert.match(d.actions.Sum_linked.actions.Add_linked.inputs.value,/field_9/);
});
test('PDF rows and total use the same complete linked snapshot after retries',async()=>{
 const d=await build();
 assert.equal(d.actions.Reset_report.inputs.value,"@createArray(outputs('Compose_7'))");
 assert.equal(d.actions.Sum_linked.actions.Linked_report_data.inputs.PRODUTO,"@item()?['field_7']");
 assert.match(d.actions.Sum_linked.actions.Linked_report_row.inputs,/Linked_report_data/);
 assert.equal(d.actions.Sum_linked.actions.Append_linked_report.inputs.value,"@outputs('Linked_report_row')");
});
test('repair planner deletes only empty depreciation orders and preserves linked zero orders',async()=>{
 const {planRepair}=await import(moduleUrl);
 const orders=[{Id:1,FORMAPGTO:'DEPRECIAÇÃO E AMORTIZAÇÃO'},{Id:2,FORMAPGTO:'DEPRECIAÇÃO E AMORTIZAÇÃO'},{Id:3,FORMAPGTO:'PIX'},{Id:4,FORMAPGTO:'DEPRECIAÇÃO E AMORTIZAÇÃO'}];
 const p=planRepair(orders,[{Id:10,AGRUPAR:'2',field_8:1,field_9:10.005,Title:'A'},{Id:11,AGRUPAR:'2',field_8:1,field_9:20,Title:'B'}],[{IDPEDIDO:4}]);
 assert.deepEqual(p.recycle,[1]);assert.equal(p.updates[0].body.VALORTOTAL,'30,01');assert.equal(p.updates[0].body.FILIAL,'DIVERSAS');
 assert.deepEqual(p.preservedHistoryOnly,[4]);
});
test('repair planning is idempotent and rejects non-finite totals',async()=>{
 const {planRepair}=await import(moduleUrl);
 const o={Id:1,FORMAPGTO:'DEPRECIAÇÃO E AMORTIZAÇÃO',VALORTOTAL:'10,00',FILIAL:'A',Title:'A'};
 assert.equal(planRepair([o],[{AGRUPAR:'1',field_8:1,field_9:10,Title:'A'}],[]).updates.length,0);
 assert.throws(()=>planRepair([o],[{AGRUPAR:'1',field_8:1,field_9:'broken',Title:'A'}],[]),/amount/i);
});

test('gallery and monthly schedule enter the same serialized depreciation flow', async () => {
  const { buildDepreciationSync } = await import('../sync.mjs');
  const original = await build();
  const { worker, scheduler } = buildDepreciationSync(original, '2027-01-01T07:00:00');
  const trigger = worker.triggers.When_request_created;
  assert.equal(trigger.inputs.host.operationId, 'GetOnNewItems');
  assert.equal(trigger.runtimeConfiguration.concurrency.runs, 1);
  assert.equal(scheduler.triggers.Recurrence.recurrence.startTime, '2027-01-01T07:00:00');
  assert.equal(scheduler.actions.Queue_monthly_run.inputs.parameters.table, trigger.inputs.parameters.table);
  const loop = worker.actions.Apply_to_each.actions;
  assert.equal(loop.Ensure_financial.expression, original.actions.Apply_to_each.actions.Ensure_financial.expression);
  assert.equal(loop.Ensure_financial.actions.Create_new_financial.inputs.parameters['item/DEPRECIACAOAPLICACAO'], 'PENDENTE');
  assert.deepEqual(loop.Create_depreciation_record.actions, original.actions.Apply_to_each.actions.Create_depreciation_record.actions);
  assert.deepEqual(worker.actions.Finalize_order, original.actions.Finalize_order);
  assert.match(worker.actions.Month_key.inputs, /Get_request.*Created/);
  assert.match(worker.actions.Eligibility_cutoff.inputs, /Get_request.*Created/);
  assert.match(worker.actions.Get_items.inputs.parameters.$filter, /Eligibility_cutoff/);
  assert.match(worker.actions.Classify_result.inputs, /Apply_to_each/);
  assert.ok(worker.actions.Get_unapplied_financial.runAfter.Condition_1.includes('Failed'));
  assert.match(worker.actions.Classify_result.inputs, /Get_unapplied_financial/);
  assert.match(worker.actions.Eligible_assets.inputs.where, /Previous_pending_assets/);
  const applied = worker.actions.Reconcile_pending.actions.Confirm_applied_asset;
  assert.match(applied.expression, /DATADEPRECIA.*VALORRESIDUAL.*VALOR_x0020_RESIDUAL/);
  assert.equal(applied.actions.Recover_application_receipt.inputs.parameters['item/DEPRECIACAOAPLICACAO'], 'APLICADA');
  assert.match(loop.Residual_after_financial.inputs, /Get_existing_history.*VALOR_x0020_RESIDUAL/);
  assert.match(loop.Update_item.actions.Write_asset_if_current.inputs.parameters['parameters/headers']['IF-MATCH'], /odata.etag/);
  assert.match(loop.Update_item.expression, /Residual_after_financial/);
  assert.notEqual(original.actions.Get_items.inputs.parameters.$filter, worker.actions.Get_items.inputs.parameters.$filter);
});
