import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppController } from '../src/app-controller.js';
import { createConversationStore } from '../src/chat/conversation-store.js';

function harness(t, { report, dayRecords } = {}) {
  t.mock.method(globalThis,'fetch',async()=>{throw new Error('Unexpected network request');});
  const handlers=new Map(),sources=[],calls=[],batchWrites=[];
  let owner={homeAccountId:'first-user'},sequence=0,saveResult=null,savePending=null;
  const view={render(){},focusComposer(){},destroy(){},on(type,fn){handlers.set(type,fn);return()=>handlers.delete(type);},emit(type,value={}){return handlers.get(type)?.({type,...value});}};
  const auth={initialize:async()=>owner,signIn:async()=>owner,getAccount:()=>owner,getToken:async()=> 'token',signOut:async()=>{}};
  const store=createConversationStore({randomUUID:()=>`irregular-${++sequence}`});
  const controller=createAppController({view,auth,store,
    client:{sendText:async()=>({status:'processed',messages:[]}),
      ...(report ? { getRhidAttendanceReport: async () => report } : {})},native:{importSharedItems:async()=>[]},
    pendingProvisionAttachmentsDataFactory:async()=>({loadUpcomingPayments:async()=>[]}),
    attendanceIrregularityDataFactory:options=>{
      sources.push(options);
      return{read:async command=>{options.assertSession();calls.push(['read',command.id]);return '';},
        listUnjustified: async ({ date }) => { options.assertSession(); calls.push(['list', date]); return dayRecords; },
        save:async command=>{
          options.assertSession();calls.push(['save',command.id]);
          if (command.pendingSupplier) batchWrites.push(command);
          if(savePending)await savePending;
          return { id: command.id, date: command.date, ...(typeof saveResult === 'function' ? saveResult(command) : saveResult) };
        }};
    },
  });
  t.after(()=>controller.stop());
  return{controller,view,auth,store,sources,calls,batchWrites,setOwner(value){owner=value;},setSaveResult(value){saveResult=value;},delaySave(value){savePending=value;}};
}

function pendingPoll(id='holiday-poll',date='2026-11-02') {
  return {id,role:'assistant',type:'poll',presentation:'attendance_multi_select',question:'VALIDAR PRESENÇAS',options:[
    {id:'pending_attendance_record:2389',label:'2389 - PESSOA ALFA',date},
    {id:'pending_attendance_record:2388',label:'2388 - PESSOA BETA',date},
    {id:'pending_attendance_other_date',label:'AVALIAR OUTRA DATA'},
  ]};
}

function batchFixture() {
  const date = '2026-11-02';
  const suppliers = [
    ['2389', 'PESSOA ALFA', '07:00;12:00;13:00;18:00'],
    ['2388', 'PESSOA BETA', '07:00;12:00;13:00;18:00'],
    ['2387', 'PESSOA FORA DO FILTRO', '06:52'],
    ['2386', 'PESSOA JORNADA REGULAR', '07:00;12:00;13:00;17:00'],
    ['2385', 'ISRAEL', '06:52'],
  ];
  return {
    date,
    dayRecords: suppliers.map(([id, name]) => ({ id, name, date })),
    report: { date, rows: suppliers.map(([id, name, punches]) => ({
      Id: id, ID_PESSOA_RHID: id, NOME_COLABORADOR: name, DATA_REFERENCIA: date, BATIDAS_RHID: punches,
    })) },
  };
}

test('encaminha o primeiro motivo para todos os elegíveis da data e repete somente falhas', async t => {
  const fixture = batchFixture();
  const h = harness(t, fixture);
  await h.controller.start();
  h.store.ingestRemoteMessages([pendingPoll()]);
  const first = { id: '2389', date: fixture.date };
  const explanation = 'Registro conferido pelo responsável';
  assert.equal((await h.view.emit('attendance-irregularity-save', { ...first, explanation, offerBatch: true })).batchAvailable, true);
  assert.equal(await h.view.emit('attendance-irregularity-batch-preview', first), 2);
  assert.deepEqual(h.batchWrites, []);
  let failed = true;
  h.setSaveResult(({ id }) => {
    if (failed && id === '2387') throw new Error('Sem conexão');
    return {};
  });
  assert.deepEqual(await h.view.emit('attendance-irregularity-batch-apply', first), {
    savedCount: 1, skippedCount: 0, remaining: ['PESSOA FORA DO FILTRO'],
  });
  failed = false;
  assert.deepEqual(await h.view.emit('attendance-irregularity-batch-apply', first), {
    savedCount: 1, skippedCount: 0, remaining: [],
  });
  assert.deepEqual(h.batchWrites.map(({ id, explanation, pendingSupplier }) => [id, explanation, pendingSupplier]), [
    ['2388', explanation, 'PESSOA BETA'],
    ['2387', explanation, 'PESSOA FORA DO FILTRO'],
    ['2387', explanation, 'PESSOA FORA DO FILTRO'],
  ]);
  await assert.rejects(h.view.emit('attendance-irregularity-batch-apply', first), /abra novamente/i);
});

test('NADA A APONTAR não é copiado para batidas ausentes mesmo após mudanças entre oferta e confirmação', async t => {
  const fixture = batchFixture();
  const h = harness(t, fixture);
  await h.controller.start();
  h.store.ingestRemoteMessages([pendingPoll()]);
  const first = { id: '2389', date: fixture.date };
  await h.view.emit('attendance-irregularity-save', { ...first, explanation: 'NADA A APONTAR', offerBatch: true });
  assert.equal(await h.view.emit('attendance-irregularity-batch-preview', first), 1);
  fixture.report.rows[1].BATIDAS_RHID = '06:52';
  assert.deepEqual(await h.view.emit('attendance-irregularity-batch-apply', first),
    { savedCount: 0, skippedCount: 1, remaining: [] });
  assert.deepEqual(h.batchWrites, []);
});

test('recusar o lote ou sair da lista impede qualquer gravação adicional', async t => {
  const fixture = batchFixture();
  const h = harness(t, fixture);
  await h.controller.start();
  h.store.ingestRemoteMessages([pendingPoll()]);
  const first = { id: '2389', date: fixture.date };
  const save = { ...first, explanation: 'Motivo comum', offerBatch: true };
  await h.view.emit('attendance-irregularity-save', save);
  assert.equal(await h.view.emit('attendance-irregularity-batch-preview', first), 2);
  h.view.emit('attendance-irregularity-batch-discard', first);
  await assert.rejects(h.view.emit('attendance-irregularity-batch-apply', first), /abra novamente/i);
  await h.view.emit('attendance-irregularity-save', save);
  await h.view.emit('attendance-irregularity-batch-preview', first);
  h.store.ingestRemoteMessages([pendingPoll('new-poll')]);
  await assert.rejects(h.view.emit('attendance-irregularity-batch-apply', first), /abra novamente/i);
  assert.deepEqual(h.batchWrites, []);
});

test('holiday success removes only the saved current-day pending record and preserves navigation',async t=>{
  const h=harness(t);await h.controller.start();h.store.ingestRemoteMessages([pendingPoll()]);
  h.setSaveResult({presence:'AUSENTE'});
  await h.view.emit('attendance-irregularity-save',{id:'2389',date:'2026-11-02',explanation:'FERIADO'});
  assert.deepEqual(h.store.getState().messages.at(-1).options.map(o=>o.id),['pending_attendance_record:2388','pending_attendance_other_date']);
});

for(const scenario of ['different date','newer poll','nonholiday'])test(`saved justification preserves pending checklist with ${scenario}`,async t=>{
  const h=harness(t);await h.controller.start();h.store.ingestRemoteMessages([pendingPoll()]);
  h.setSaveResult(scenario==='nonholiday'?{}:{presence:'AUSENTE'});
  let release;h.delaySave(new Promise(resolve=>{release=resolve;}));
  const pending=h.view.emit('attendance-irregularity-save',{id:'2389',date:scenario==='different date'?'2026-11-01':'2026-11-02',explanation:scenario==='nonholiday'?'Saída autorizada.':'FERIADO'});
  if(scenario==='newer poll')h.store.ingestRemoteMessages([pendingPoll('new-poll')]);
  release();await pending;
  assert.equal(h.store.getState().messages.at(-1).options.length,3);
});

test('holiday save finishing after account change cannot alter the new session checklist',async t=>{
  const h=harness(t);await h.controller.start();h.store.ingestRemoteMessages([pendingPoll()]);
  h.setSaveResult({presence:'AUSENTE'});
  let release;h.delaySave(new Promise(resolve=>{release=resolve;}));
  const pending=h.view.emit('attendance-irregularity-save',{id:'2389',date:'2026-11-02',explanation:'FERIADO'});
  const rejected=assert.rejects(pending,/sessão mudou/i);
  h.setOwner({homeAccountId:'new-user'});release();await rejected;
  assert.equal(h.store.getState().messages.at(-1).options.length,3);
});

test('read and submit reuse one guarded attendance data source per authenticated session',async t=>{
  const h=harness(t);await h.controller.start();
  const command={id:'2249',date:'2026-10-16'};
  assert.equal(await h.view.emit('attendance-irregularity-read',command),'');
  await h.view.emit('attendance-irregularity-save',{...command,explanation:'Saída autorizada.'});
  await h.view.emit('attendance-irregularity-read',command);
  assert.equal(h.sources.length,1);
  assert.deepEqual(h.calls,[['read','2249'],['save','2249'],['read','2249']]);
  const first=h.sources[0];
  await h.view.emit('sign-out');
  assert.throws(()=>first.assertSession(),/sessão mudou/i);
  h.setOwner({homeAccountId:'second-user'});await h.view.emit('sign-in');
  await h.view.emit('attendance-irregularity-read',command);
  assert.equal(h.sources.length,2);
  assert.throws(()=>first.assertSession(),/sessão mudou/i);
  h.controller.stop();assert.throws(()=>h.sources[1].assertSession(),/sessão mudou/i);
});

test('cached attendance access rejects an auth-account change even before controller session notification',async t=>{
  const h=harness(t);await h.controller.start();
  await h.view.emit('attendance-irregularity-read',{id:'2249',date:'2026-10-16'});
  h.setOwner({homeAccountId:'other-user'});
  await assert.rejects(h.view.emit('attendance-irregularity-save',{id:'2249',date:'2026-10-16',explanation:'Motivo'}),/sessão mudou/i);
  assert.deepEqual(h.calls,[['read','2249']]);
});

test('a delayed token failure after sign-out never launches authorization for the old session',async t=>{
  const h=harness(t);await h.controller.start();
  await h.view.emit('attendance-irregularity-read',{id:'2249',date:'2026-10-16'});
  let rejectToken,authorizations=0;
  const token=new Promise((resolve,reject)=>{rejectToken=reject;});
  h.auth.getToken=()=>token;
  h.auth.authorize=async()=>{authorizations++;};
  const pending=h.sources[0].tokenProvider(['Sites.ReadWrite.All']);
  await h.view.emit('sign-out');
  rejectToken(Object.assign(new Error('Expired'),{code:'AUTH_REQUIRED'}));
  await assert.rejects(pending,/sessão mudou/i);
  assert.equal(authorizations,0);
});

test('parallel reads share one interactive authorization and discard settled token requests',async t=>{
  const h=harness(t);await h.controller.start();
  await h.view.emit('attendance-irregularity-read',{id:'2249',date:'2026-10-16'});
  let release,authorized=false,authorizations=0,tokenReads=0;
  const authorization=new Promise(resolve=>{release=resolve;});
  h.auth.getToken=async()=>{tokenReads++;if(!authorized)throw Object.assign(new Error('Login'),{code:'AUTH_REQUIRED'});return 'fresh-token';};
  h.auth.authorize=async()=>{authorizations++;await authorization;authorized=true;};
  const provider=h.sources[0].tokenProvider;
  const first=provider(['Sites.Read.All']),second=provider(['Sites.Read.All']);
  await new Promise(resolve=>setImmediate(resolve));
  try{assert.equal(authorizations,1);}
  finally{release();await Promise.all([first,second]);}
  assert.equal(await provider(['Sites.Read.All']),'fresh-token');
  assert.equal(tokenReads,3,'one initial token, one post-authorization token, then a new request after settlement');
});

test('a failed shared authorization is evicted and can be retried',async t=>{
  const h=harness(t);await h.controller.start();
  await h.view.emit('attendance-irregularity-read',{id:'2249',date:'2026-10-16'});
  let attempt=0,authorized=false;
  h.auth.getToken=async()=>{if(!authorized)throw Object.assign(new Error('Login'),{code:'AUTH_REQUIRED'});return 'fresh-token';};
  h.auth.authorize=async()=>{if(++attempt===1)throw new Error('Cancelado');authorized=true;};
  const provider=h.sources[0].tokenProvider;
  const results=await Promise.allSettled([provider(['Sites.Read.All']),provider(['Sites.Read.All'])]);
  assert.ok(results.every(result=>result.status==='rejected'));
  assert.equal(await provider(['Sites.Read.All']),'fresh-token');
  assert.equal(attempt,2);
});
