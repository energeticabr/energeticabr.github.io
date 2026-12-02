import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createSharePointRepository } from '../../../portal/data/sharepoint-repository.js';
import { createNfeProposalPosting, decodeNfeStoredRecord } from '../src/chat/nfe-proposal-posting.js';
import { createNfeLearningExample, createNfeLearningModel } from '../src/chat/nfe-proposal-learning.js';

const key = '35261112345678000123550010000000011000000011';
const pdfName = `DANFE-${key}-0123456789abcdef.pdf`;
const xmlUrl = 'https://company.example/sites/finance/Documentos/xml-original.xml';
const invoice = { id:'7', key, pdfName, type:'NF-e', xmlUrl, number:'1' };
const pdf = new Blob(['%PDF-1.7\noriginal\n%%EOF\n'], { type:'application/pdf' });
const wrongPdf = new Blob(['%PDF-1.7\ndifferent\n%%EOF\n'], { type:'application/pdf' });
const draft = { lines:[{ number:1, account:'A' }, { number:2, account:'B' }] };
const expected = { invoiceId:'7', orderId:'40', launchIds:['50','51'] };

test('proposal uploads internal attachments alongside the fiscal files and preserves same-name bytes', async () => {
  const { service,files,tables } = fixture();
  const additionalAttachments = [new File(['photo'], 'foto.jpg'), new File(['other'], pdfName.replace('.pdf','.jpg')),
    new File(['different photo'], 'foto.jpg')];
  await service().submit(invoice, draft, { additionalAttachments });
  assert.equal(files.size, 4);
  for (const file of additionalAttachments) assert.ok([...files.values()].some(bytes => Buffer.from(bytes).equals(Buffer.from(file.name === 'foto.jpg' && file.size === 5 ? 'photo' : file.name === 'foto.jpg' ? 'different photo' : 'other'))));
  await service().submit(invoice, draft, { additionalAttachments });
  assert.equal(files.size, 4);
  assert.equal(tables.NOTASPENDENTES.length, 1);
  assert.equal(tables.LANCAMENTOS.length, 2);
});

test('proposal cannot finish after a failed internal upload without recovering the reserved file', async () => {
  const { service,state,fiscal,tables } = fixture();
  const file = new File(['photo'], 'foto.jpg');
  state.rejectAttachmentName = 'foto.jpg';
  await assert.rejects(service().submit(invoice, draft, { additionalAttachments:[file] }), /attachment upload unavailable/);
  state.rejectAttachmentName = null;
  await assert.rejects(service().submit(invoice, draft), /anexo.*foto.jpg/i);
  assert.equal(fiscal.IDPEDIDO, null);
  await service().submit(invoice, draft, { additionalAttachments:[file] });
  assert.equal(tables.NOTASPENDENTES.length, 1);
  assert.equal(tables.LANCAMENTOS.length, 2);
});

test('proposal recovers uploaded internal files from the pending order after losing local files', async () => {
  const { service,state,files } = fixture();
  state.rejectLine = `${key}-2`;
  await assert.rejects(service().submit(invoice, draft, { additionalAttachments:[new File(['photo'], 'foto.jpg')] }), /launch creation unavailable/);
  state.rejectLine = null;
  await service().submit(invoice, draft);
  assert.deepEqual(Buffer.from(files.get('foto.jpg')), Buffer.from('photo'));
});

test('a competing reservation cannot lose another devices required attachment', async () => {
  const a=fixture();a.state.rejectAttachmentName='a.jpg';
  await assert.rejects(a.service().submit(invoice,draft,{additionalAttachments:[new File(['a'],'a.jpg')]}));
  const b=fixture();
  b.state.onDownload=()=>{b.state.onDownload=null;b.fiscal.NFEPROPOSTA=a.fiscal.NFEPROPOSTA;b.state.revision++;};
  await assert.rejects(b.service().submit(invoice,draft,{additionalAttachments:[new File(['b'],'b.jpg')]}),/anexos.*outra sessão/i);
  assert.equal(b.fiscal.IDPEDIDO,null);
  assert.equal(b.fiscal.NFEPROPOSTA,a.fiscal.NFEPROPOSTA);
});

test('late files can resume on a linked order without creating or editing financial rows', async()=>{
  const h=fixture();await h.service().submit(invoice,draft);
  h.state.rejectAttachmentName='late.jpg';
  await assert.rejects(h.service().appendAttachments(invoice,[new File(['late'],'late.jpg')]),/attachment upload unavailable/);
  h.state.rejectAttachmentName=null;
  await h.service().appendAttachments(invoice,[new File(['late'],'late.jpg'),new File(['different'],'late.jpg')]);
  assert.equal(h.files.size,3);assert.equal(h.tables.NOTASPENDENTES.length,1);assert.equal(h.tables.LANCAMENTOS.length,2);
  assert.equal(h.fiscal.IDPEDIDO,40);
});

test('reselecting original bytes under new camera filenames recovers every reserved name',async()=>{
  const h=fixture();h.state.rejectAttachmentName='second.jpg';
  await assert.rejects(h.service().submit(invoice,draft,{additionalAttachments:[new File(['same photo'],'first.jpg'),new File(['same photo'],'second.jpg')]}));
  h.state.rejectAttachmentName=null;
  await h.service().submit(invoice,draft,{additionalAttachments:[new File(['same photo'],'foto-new-id.jpg')]});
  assert.equal(h.files.size,3);assert.deepEqual(Buffer.from(h.files.get('second.jpg')),Buffer.from('same photo'));
});

function fixture(provision = false) {
  const parents = provision ? 'DESCRITIVOPROVISAO' : 'NOTASPENDENTES';
  const children = provision ? 'PROVISÃO PGTOS' : 'LANCAMENTOS';
  const fiscal = { IDPEDIDO:null, NFEPROPOSTA:null, CHAVE_ACESSO:key, TIPO_FISCAL:'NF-e', DIRECAO:'ENTRADA',
    STATUS_IMPORTACAO:'XML_COMPLETO', SITUACAO:'AUTORIZADA', STATUS_DANFE:'DISPONIVEL',
    DANFE_URL:{ Url:`https://company.example/sites/finance/Lists/Notas/Attachments/7/${pdfName}` },
    XML_URL:{ Url:xmlUrl }, NUMERO_NOTA:'1' };
  const tables = { NOTASPENDENTES:[], LANCAMENTOS:[], DESCRITIVOPROVISAO:[], 'PROVISÃO PGTOS':[] };
  const files = new Map();
  const childFiles = new Map();
  const events = [];
  const state = { revision:1, orderRevision:1, sourcePdf:pdf };
  const attachmentListId = '12345678-1234-1234-1234-123456789abc';
  const attachmentRepository = createSharePointRepository(
    { async request() { assert.fail('attachments must use the SharePoint REST transport'); } },
    { personal:{ host:'personal.example', path:'/personal/account' } },
    { attachmentTransport:{ async request(_site, path) {
      assert.match(path, /\/items\(40\)\/AttachmentFiles(?:\?|$)/);
      return { value:[...files.keys()].map(FileName => ({ FileName })) };
    } } },
  );
  function fiscalItem() { return { id:'7', eTag:`\"${state.revision}\"`, fields:structuredClone(fiscal) }; }
  const repository = {
    async resolveList(site, [name]) {
      assert.equal(site, name === 'NOTAS_FISCAIS_SEFAZ' ? 'company' : 'personal');
      return { status:'resolved', id:name };
    },
    async getColumns(site, list, options) {
      assert.equal(site, 'personal');
      assert.equal(options.includeHidden, true);
      const name = [parents,'NOTASPENDENTES'].includes(list) ? 'NFEORIGEM' : 'NFELINHA';
      return [{ name, text:{ allowMultipleLines:false }, readOnly:false, required:false,
        indexed:true, enforceUniqueValues:state.withoutUniqueConstraint !== name }];
    },
    async getItem(site, list, id) {
      if (list === 'NOTAS_FISCAIS_SEFAZ') return fiscalItem();
      assert.equal(site, 'personal');
      const item = structuredClone(tables[list].find(item => item.id === id));
      if (item) item.eTag = list === 'NOTASPENDENTES' ? `\"${state.orderRevision}\"` : '"1"';
      if (item && state.normalizeFinancialReadback) state.normalizeFinancialReadback(item.fields);
      return item;
    },
    async updateItem(site, list, id, fields, { eTag }) {
      if (site === 'personal') {
        if (provision && [parents,children].includes(list)) {
          assert.equal(tables[children].length, 2, 'a provision must stay out of payment until all lines exist');
          assert.ok(files.has(pdfName));
          const item = tables[list].find(item => item.id === id);
          assert.notEqual(item.fields.STATUS, 'PAGAMENTO PREVISTO');
          assert.equal(fields.STATUS, 'PAGAMENTO PREVISTO');
          Object.assign(item.fields, fields);
          events.push(`activate:${id}`);
          return this.getItem(site, list, id);
        }
        assert.deepEqual([list,id,fields,eTag], ['NOTASPENDENTES','40',{ NOTAFISCAL:'SUBMETIDO' },`\"${state.orderRevision}\"`]);
        assert.equal(tables.NOTASPENDENTES[0].fields.NOTAFISCAL, 'PENDENTE');
        assert.equal(tables.LANCAMENTOS.length, 2);
        if (state.rejectPromotion) throw new Error('promotion unavailable');
        Object.assign(tables.NOTASPENDENTES[0].fields, fields);
        state.orderRevision++;
        events.push('promote');
        if (state.losePromotion) throw new Error('response lost after fiscal promotion');
        return this.getItem(site, list, id);
      }
      assert.equal(site, 'company');
      assert.equal(list, 'NOTAS_FISCAIS_SEFAZ');
      assert.equal(id, '7');
      if (eTag !== `\"${state.revision}\"`) throw new Error('ETag conflict');
      if (state.rejectLearning && fields.NFEAPRENDIZADO) {
        throw Object.assign(new Error('NFEAPRENDIZADO is read-only'), { status:400 });
      }
      events.push(fields.IDPEDIDO || fields.NFEDESCRITIVO ? 'link' : 'reserve');
      Object.assign(fiscal, fields);
      state.revision++;
      if ((fields.IDPEDIDO || fields.NFEDESCRITIVO) && state.loseLink) throw new Error('response lost after fiscal update');
      return fiscalItem();
    },
    async getItems(site, list, query) {
      assert.equal(site, 'personal');
      const match = decodeURIComponent(String(query)).match(/fields\/(NFEORIGEM|NFELINHA) eq '([A-Z0-9-]+)'/);
      assert.ok(match, 'a financial retry must search an exact unique key');
      return structuredClone(tables[list].filter(row => row.fields[match[1]] === match[2]));
    },
    async createItem(site, list, fields) {
      assert.equal(site, 'personal');
      assert.ok(fiscal.NFEPROPOSTA, 'financial writes require a durable fiscal reservation');
      const technical = list === parents ? 'NFEORIGEM' : 'NFELINHA';
      if (tables[list].some(row => row.fields[technical] === fields[technical])) throw new Error('unique key conflict');
      if (list === children && state.rejectLine === fields[technical]) throw new Error('launch creation unavailable');
      const id = String((list === parents ? 40 : 50) + tables[list].length);
      tables[list].push({ id, fields:structuredClone(fields) });
      events.push(`${list}:${id}`);
      if (list === 'LANCAMENTOS' && state.changeFiscalAfterLaunch === id) {
        fiscal.XML_URL = { Url:xmlUrl.replace('original', 'corrigido') };
        state.revision++;
      }
      if (list === 'LANCAMENTOS') state.afterLaunch?.({ id, tables, files });
      if (state.loseCreate === fields[technical]) throw new Error('response lost after creation');
      return { id };
    },
    async listAttachments(site, list, id, options) {
      if (list === children) return [...(childFiles.get(id)?.keys() || [])].map(name => ({name}));
      assert.deepEqual([site,list,id], ['personal',parents,'40']);
      return attachmentRepository.listAttachments(site, attachmentListId, id, options);
    },
    async uploadAttachment(site, list, id, file, name) {
      if (list === children) { if (state.rejectChildAttachment === id) throw new Error('child attachment unavailable'); if (!childFiles.has(id)) childFiles.set(id, new Map()); childFiles.get(id).set(name, await file.arrayBuffer()); return; }
      assert.deepEqual([site,list,id], ['personal',parents,'40']);
      if (state.rejectAttachment || state.rejectAttachmentName === name) throw new Error('attachment upload unavailable');
      const bytes = await file.arrayBuffer();
      if (files.has(name)) throw new Error('duplicate file name');
      files.set(name, bytes);
      events.push('attach');
      if (state.loseAttachment) throw new Error('response lost after attachment');
    },
    async downloadAttachment(site, list, id, name) {
      if (list === children) return childFiles.get(id)?.get(name);
      assert.deepEqual([site,list,id], ['personal',parents,'40']);
      if (state.rejectAttachmentRead) throw new Error('attachment read unavailable');
      return files.get(name);
    },
  };
  async function prepare(_row, input, options) {
    (state.prepareReserved ??= []).push(options.reserved);
    if (state.prepareUnavailable) throw new Error('catalog unavailable');
    return { draft:input, learning:state.learning, orderFields:{ FORNECEDOR:'Fornecedor fictício', VALORTOTAL:15, DATAPEDIDO:'2026-11-08T12:00:00Z',
      STATUS:'PENDENTE AUDITORIA', NOTAFISCAL:'SUBMETIDO' },
      launchFields:input.lines.map(({ number,account }) => ({ number, fields:{ field_14:account, field_8:1, field_2:'2026-11-08T12:00:00Z', field_4:'2026-11-18T12:00:00Z' } })) };
  }
  const service = (asProvision = provision) => createNfeProposalPosting({ repository, provision:asProvision, assertSession:() => {},
    authorizeWrite:async () => { if (state.unauthorized) throw new Error('write consent denied'); },
    resolveLearningScope:async () => state.scope ?? 'a'.repeat(64),
    prepare:asProvision ? async (_, input) => ({
      draft:input, parentFields:{ FORNECEDOR:'Fornecedor fictício', VALORTOTAL:'15',
        STATUS:'PAGAMENTO PREVISTO', DATAPREVISTOPGTO:'2026-11-15T12:00:00Z' },
      provisionFields:input.lines.map(({ number,account }) => ({
        number, fields:{ FORMAPGTO:account, PGTOAGENDADO:'PENDENTE', STATUS:'PAGAMENTO PREVISTO' },
      })),
    }) : prepare,
    downloadPdf:async () => { state.onDownload?.(); return state.sourcePdf; },
    downloadAttachments:async () => {
      state.onDownload?.();
      return [new File([state.sourcePdf], pdfName, { type:'application/pdf' }), ...(state.extraSourceFiles || [])];
    } });
  return { fiscal, tables, files, childFiles, events, state, service };
}

test('marks a retry as reserved before regenerating its frozen plan', async () => {
  const { state, service } = fixture();
  state.rejectLine = `${key}-2`;
  await assert.rejects(service().submit(invoice, draft), /launch creation unavailable/);
  state.rejectLine = null;
  await service().submit(invoice, await service().loadReservation(invoice));
  assert.deepEqual(state.prepareReserved, [false,true]);
});

for (const provision of [false,true]) {
  test(`${provision ? 'provision' : 'order'} carries all DDA installments and non-PDF fiscal attachments, without duplicates`, async () => {
    const { files,tables,state,service } = fixture(provision);
    state.extraSourceFiles = [new File([pdf], 'DDA-41-boleto.pdf'), new File([wrongPdf], 'DDA-42-boleto.pdf'),
      new File(['<nfe>original</nfe>'], 'nota.xml', { type:'application/xml' }), new File(['imagem'], 'comprovante.png')];
    const receipt = await service().submit(invoice,draft);
    assert.equal(files.size, 5);
    for (const file of state.extraSourceFiles) assert.deepEqual(files.get(file.name), await file.arrayBuffer());
    assert.deepEqual(await service().submit(invoice,draft), receipt);
    assert.equal(tables[provision ? 'DESCRITIVOPROVISAO' : 'NOTASPENDENTES'].length, 1);
    assert.equal(tables[provision ? 'PROVISÃO PGTOS' : 'LANCAMENTOS'].length, 2);
  });

  test(`${provision ? 'provision' : 'order'} stays unlinked when a DDA fails, then resumes with late attachments`, async () => {
    const { fiscal,files,tables,state,service } = fixture(provision);
    state.extraSourceFiles = [new File([pdf], 'DDA-41-boleto.pdf')];
    state.rejectAttachmentName = 'DDA-41-boleto.pdf';
    await assert.rejects(service().submit(invoice,draft), /upload unavailable/);
    assert.ok(!fiscal.IDPEDIDO && !fiscal.NFEDESCRITIVO);
    assert.equal(tables[provision ? 'PROVISÃO PGTOS' : 'LANCAMENTOS'].length, 0);
    state.rejectAttachmentName = null;
    state.extraSourceFiles.push(new File([wrongPdf], 'DDA-42-boleto.pdf'));
    await service().submit(invoice,draft);
    assert.equal(files.size, 3);
    assert.equal(tables[provision ? 'DESCRITIVOPROVISAO' : 'NOTASPENDENTES'].length, 1);
  });
}

test('preserves a conflicting DDA attachment and does not complete financial posting', async () => {
  const { fiscal,files,state,service } = fixture();
  state.extraSourceFiles = [new File([pdf], 'DDA-41-boleto.pdf')];
  files.set('DDA-41-boleto.pdf', await wrongPdf.arrayBuffer());
  await assert.rejects(service().submit(invoice,draft), /diverge/i);
  assert.equal(fiscal.IDPEDIDO, null);
  assert.deepEqual(files.get('DDA-41-boleto.pdf'), await wrongPdf.arrayBuffer());
});

test('a DDA arriving during posting prevents an incomplete link and is included by retry', async () => {
  const { fiscal,files,state,service } = fixture();
  state.afterLaunch = ({ id }) => { if (id === '51') state.extraSourceFiles = [new File([pdf], 'DDA-41-boleto.pdf')]; };
  await assert.rejects(service().submit(invoice,draft), /anexos.*mudar|anexos.*altera/i);
  assert.equal(fiscal.IDPEDIDO, null);
  state.afterLaunch = null;
  await service().submit(invoice,draft);
  assert.ok(files.has('DDA-41-boleto.pdf'));
});

test('a DDA arriving after financial linking is added without changing or recreating financial rows', async () => {
  const { files,tables,state,service } = fixture();
  await service().submit(invoice,draft);
  const before = structuredClone(tables);
  state.extraSourceFiles = [new File([pdf], 'DDA-41-boleto.pdf')];
  await service().submit(invoice,draft);
  assert.ok(files.has('DDA-41-boleto.pdf'));
  assert.deepEqual(tables, before);
});

test('a DDA arriving during final destination readback cannot be hidden by a newer fiscal version', async () => {
  const { fiscal,files,state,service } = fixture();
  state.afterLaunch = ({ id }) => {
    if (id !== '51') return;
    state.normalizeFinancialReadback = fields => {
      if (fields.NFELINHA !== `${key}-1`) return;
      state.extraSourceFiles = [new File([pdf], 'DDA-late.pdf')];
      state.revision++;
      state.normalizeFinancialReadback = null;
    };
  };
  await assert.rejects(service().submit(invoice,draft), /anexos.*mudar|anexos.*altera/i);
  assert.equal(fiscal.IDPEDIDO, null);
  assert.equal(files.has('DDA-late.pdf'), false);
  state.afterLaunch = null;
  await service().submit(invoice,draft);
  assert.ok(files.has('DDA-late.pdf'));
});

test('invalid or duplicate source attachment names and incomplete DDA PDFs stop before reservation', async () => {
  for (const extra of [new File([pdf], '../boleto.pdf'), new File([pdf], pdfName.toLowerCase()),
    new File(['%PDF-1.7\ntruncated'], 'DDA-41.pdf'), new File([], 'vazio.xml')]) {
    const { events,state,service } = fixture();
    state.extraSourceFiles = [extra];
    await assert.rejects(service().submit(invoice,draft));
    assert.deepEqual(events, []);
  }
});

test('a source attachment change after the final manifest invalidates the conditional fiscal link', async () => {
  const { fiscal,files,tables,state,service } = fixture();
  let downloads = 0;
  state.onDownload = () => {
    if (++downloads !== 2) return;
    state.normalizeFinancialReadback = fields => {
      if (!fields.NFEORIGEM) return;
      state.extraSourceFiles = [new File([pdf], 'DDA-last-moment.pdf')];
      state.revision++;
      state.normalizeFinancialReadback = null;
    };
  };
  await assert.rejects(service().submit(invoice,draft), /vínculo.*não foi confirmado/);
  assert.equal(fiscal.IDPEDIDO, null);
  state.onDownload = null;
  await service().submit(invoice,draft);
  assert.ok(files.has('DDA-last-moment.pdf'));
  assert.equal(tables.NOTASPENDENTES.length, 1);
  assert.equal(tables.LANCAMENTOS.length, 2);
});

test('provision reserves the fiscal note, resumes partial writes, and links only the confirmed description', async () => {
  const { fiscal,tables,events,state,service } = fixture(true);
  state.rejectLine = `${key}-2`;
  await assert.rejects(service().submit(invoice,draft), /creation unavailable/);
  assert.equal(fiscal.NFEDESCRITIVO, undefined);
  assert.notEqual(tables.DESCRITIVOPROVISAO[0].fields.STATUS, 'PAGAMENTO PREVISTO');
  assert.equal(tables.DESCRITIVOPROVISAO[0].fields.VALORTOTAL, null);
  assert.notEqual(tables['PROVISÃO PGTOS'][0].fields.STATUS, 'PAGAMENTO PREVISTO');
  await assert.rejects(service(false).submit(invoice,draft), /provisão/i);
  state.rejectLine = null;
  state.loseLink = true;
  assert.deepEqual(await service().submit(invoice, await service().loadReservation(invoice)),
    { invoiceId:'7', provisionDescriptionId:'40', provisionIds:['50','51'] });
  assert.equal(fiscal.NFEDESCRITIVO, 40);
  assert.equal(fiscal.IDPEDIDO, null);
  assert.deepEqual(JSON.parse(fiscal.NFEPROPOSTA), { version:2, provisionDescriptionId:'40' });
  assert.equal(tables.NOTASPENDENTES.length + tables.LANCAMENTOS.length, 0);
  assert.deepEqual(tables['PROVISÃO PGTOS'].map(({ fields }) => fields.DESCRITIVOPROVISAO), ['40','40']);
  assert.deepEqual(events, ['reserve','DESCRITIVOPROVISAO:40','attach','PROVISÃO PGTOS:50','PROVISÃO PGTOS:51','activate:50','activate:51','activate:40','link']);
  assert.deepEqual(await service().submit(invoice,draft), { invoiceId:'7', provisionDescriptionId:'40', provisionIds:['50','51'] });
  await assert.rejects(service(false).submit(invoice,draft), /provisão/i);
});

test('reserves, creates the order, confirms its PDF, creates both launches and links last', async () => {
  const { fiscal,tables,files,events,service } = fixture();
  assert.deepEqual(await service().submit(invoice,draft), expected);
  assert.deepEqual(events, ['reserve','NOTASPENDENTES:40','attach','LANCAMENTOS:50','LANCAMENTOS:51','promote','link']);
  assert.equal(tables.NOTASPENDENTES[0].fields.NOTAFISCAL, 'SUBMETIDO');
  assert.equal(tables.NOTASPENDENTES[0].fields.STATUS, 'PENDENTE AUDITORIA');
  assert.equal(fiscal.IDPEDIDO, 40);
  assert.equal(fiscal.NFEPROPOSTA, null);
  assert.deepEqual(tables.LANCAMENTOS.map(({ fields }) => [fields.AGRUPAR,fields.field_14]), [['40','A'],['40','B']]);
  assert.deepEqual(files.get(pdfName), await pdf.arrayBuffer());
});

test('a provision resumes with the already attached PDF using SharePoint attachment metadata', async () => {
  const { fiscal,tables,files,events,state,service } = fixture(true);
  state.rejectAttachmentRead = true;
  await assert.rejects(service().submit(invoice,draft), /attachment read unavailable/);
  assert.equal(fiscal.NFEDESCRITIVO, undefined);
  assert.equal(tables['PROVISÃO PGTOS'].length, 0);
  assert.equal(files.size, 1);

  state.rejectAttachmentRead = false;
  assert.deepEqual(await service().submit(invoice, await service().loadReservation(invoice)),
    { invoiceId:'7', provisionDescriptionId:'40', provisionIds:['50','51'] });
  assert.equal(fiscal.NFEDESCRITIVO, 40);
  assert.equal(tables.DESCRITIVOPROVISAO.length, 1);
  assert.equal(events.filter(event => event === 'attach').length, 1);
  assert.deepEqual(files.get(pdfName), await pdf.arrayBuffer());
});

test('publishes one learning example atomically with the confirmed link after a retry', async () => {
  const { fiscal,events,state,service } = fixture();
  const example = { version:1, issuer:'issuer', lines:[{ productId:'71', changed:['productId'] }] };
  state.learning = { scope:'a'.repeat(64), example };
  state.rejectLine = `${key}-2`;
  await assert.rejects(service().submit(invoice,draft), /launch creation unavailable/);
  assert.equal(fiscal.NFEAPRENDIZADO, undefined);
  assert.equal(fiscal.NFEAPRENDIZCHAVE, undefined);
  state.rejectLine = null;
  state.learning = undefined;
  state.loseLink = true;
  await service().submit(invoice, await service().loadReservation(invoice));
  assert.equal(fiscal.IDPEDIDO, 40);
  assert.equal(fiscal.NFEAPRENDIZCHAVE, 'a'.repeat(64));
  const { at, ...confirmedExample } = JSON.parse(fiscal.NFEAPRENDIZADO);
  assert.ok(Number.isFinite(at));
  assert.deepEqual(confirmedExample, example);
  await service().submit(invoice,draft);
  assert.equal(events.filter(event => event === 'link').length, 1);
});

test('completes financial posting if SharePoint rejects the learning column', async () => {
  const { fiscal,events,state,service } = fixture();
  state.learning = { scope:'a'.repeat(64), example:{ version:1, lines:[] } };
  state.rejectLearning = true;
  assert.deepEqual(await service().submit(invoice,draft), expected);
  assert.equal(fiscal.IDPEDIDO, 40);
  assert.equal(fiscal.NFEAPRENDIZADO, undefined);
  assert.deepEqual(events, ['reserve','NOTASPENDENTES:40','attach','LANCAMENTOS:50','LANCAMENTOS:51','promote','link']);
});

test('resuming a proposal with a different Microsoft account does not publish its correction', async () => {
  const { fiscal,state,service } = fixture();
  state.learning = { scope:'a'.repeat(64), example:{ version:1, lines:[] } };
  state.rejectLine = `${key}-2`;
  await assert.rejects(service().submit(invoice,draft), /launch creation unavailable/);
  state.rejectLine = null;
  state.scope = 'b'.repeat(64);
  assert.deepEqual(await service().submit(invoice,await service().loadReservation(invoice)), expected);
  assert.equal(fiscal.IDPEDIDO, 40);
  assert.equal(fiscal.NFEAPRENDIZADO, undefined);
});

test('reopens a partial attempt with its frozen payload and resumes in a different service instance', async () => {
  const { fiscal,tables,events,state,service } = fixture();
  state.rejectLine = `${key}-2`;
  await assert.rejects(service().submit(invoice,draft), /launch creation unavailable/);
  assert.equal(fiscal.IDPEDIDO, null);
  assert.equal(tables.LANCAMENTOS.length, 1);
  assert.equal(tables.NOTASPENDENTES[0].fields.NOTAFISCAL, 'PENDENTE');
  const stored = JSON.parse(fiscal.NFEPROPOSTA);
  assert.match(stored.planHash, /^[a-f0-9]{64}$/);
  assert.deepEqual(stored.draft, draft);
  assert.equal('payload' in stored, false);
  assert.deepEqual(await service().loadReservation(invoice), draft);
  const edited = { lines:[{ number:1, account:'C' }, draft.lines[1]] };
  await assert.rejects(service().submit(invoice,edited), /reserva|proposta/i);
  state.rejectLine = null;
  state.prepareUnavailable = true;
  await assert.rejects(service().submit(invoice,draft), /catalog unavailable/);
  assert.equal(tables.LANCAMENTOS.length, 1);
  state.prepareUnavailable = false;
  assert.deepEqual(await service().submit(invoice,draft), expected);
  assert.equal(events.filter(event => event === 'reserve').length, 1);
  assert.equal(tables.NOTASPENDENTES.length, 1);
});

test('recovers lost create, attachment, audit promotion and final link responses without duplicates', async () => {
  const { tables,files,events,state,service } = fixture();
  Object.assign(state, { loseCreate:key, loseAttachment:true, losePromotion:true, loseLink:true });
  assert.deepEqual(await service().submit(invoice,draft), expected);
  assert.deepEqual(await service().submit(invoice,draft), expected);
  assert.equal(tables.NOTASPENDENTES.length, 1);
  assert.equal(tables.LANCAMENTOS.length, 2);
  assert.equal(files.size, 1);
  assert.equal(events.filter(event => event === 'promote').length, 1);
  assert.equal(events.filter(event => event === 'link').length, 1);
});

test('two simultaneous instances share the reservation and create one order and one of each fiscal line', async () => {
  const { tables,files,events,service } = fixture();
  const results = await Promise.all([service().submit(invoice,draft), service().submit(invoice,draft)]);
  assert.deepEqual(results, [expected,expected]);
  assert.equal(tables.NOTASPENDENTES.length, 1);
  assert.equal(tables.LANCAMENTOS.length, 2);
  assert.equal(files.size, 1);
  assert.equal(events.filter(event => event === 'attach').length, 1);
});

test('an existing manual link, unavailable PDF or stale fiscal key cannot create financial records', async () => {
  const scenarios = [
    ({ fiscal }) => { fiscal.IDPEDIDO = 99; },
    ({ fiscal }) => { fiscal.CHAVE_ACESSO = key.replace(/1$/, '2'); },
    ({ fiscal }) => { fiscal.SITUACAO = 'CANCELADA'; },
    ({ fiscal }) => { fiscal.DIRECAO = 'SAÍDA'; },
    ({ fiscal }) => { fiscal.DIRECAO = ''; },
    ({ state }) => { state.sourcePdf = new Blob(['bad PDF']); },
    ({ state }) => { state.unauthorized = true; },
  ];
  for (const configure of scenarios) {
    const setup = fixture();
    configure(setup);
    await assert.rejects(setup.service().submit(invoice,draft));
    assert.deepEqual(setup.events, []);
  }
});

test('requires a positive buyer role for national NFS-e', async () => {
  const { fiscal,events,service } = fixture();
  const serviceInvoice = { ...invoice, key:'1'.repeat(50), type:'NFS-e' };
  Object.assign(fiscal, { CHAVE_ACESSO:serviceInvoice.key, TIPO_FISCAL:'NFS-e', PAPEL_EMPRESA:'' });
  await assert.rejects(service().submit(serviceInvoice,draft), /não está apta/);
  assert.deepEqual(events, []);
});

test('blocks a same-key XML correction or changed number before reserving a stale preview', async () => {
  for (const change of [{ XML_URL:{ Url:xmlUrl.replace('original', 'corrigido') } }, { NUMERO_NOTA:'2' }]) {
    const { fiscal,events,service } = fixture();
    Object.assign(fiscal, change);
    await assert.rejects(service().loadReservation(invoice), /XML|número/i);
    await assert.rejects(service().submit(invoice,draft), /XML|número/i);
    assert.deepEqual(events, []);
  }
});

test('a same-key XML correction during financial work blocks promotion and final link', async () => {
  const { fiscal,tables,state,service } = fixture();
  state.changeFiscalAfterLaunch = '51';
  await assert.rejects(service().submit(invoice,draft), /XML/i);
  assert.equal(fiscal.IDPEDIDO, null);
  assert.equal(tables.NOTASPENDENTES[0].fields.NOTAFISCAL, 'PENDENTE');
});

test('keeps an actually blank fiscal number eligible', async () => {
  const { fiscal,service } = fixture();
  fiscal.NUMERO_NOTA = null;
  assert.deepEqual(await service().submit({ ...invoice, number:'' },draft), expected);
});

test('checks earlier launches and the order PDF again before promoting and linking', async () => {
  const removals = [
    ({ tables }) => { tables.LANCAMENTOS.shift(); },
    ({ files }) => { files.delete(pdfName); },
  ];
  for (const remove of removals) {
    const { fiscal,events,state,service } = fixture();
    state.afterLaunch = context => { if (context.id === '51') remove(context); };
    await assert.rejects(service().submit(invoice,draft), /diverg|indisponível/);
    assert.equal(fiscal.IDPEDIDO, null);
    assert.equal(events.includes('promote'), false);
    assert.equal(events.includes('link'), false);
  }
});

test('notifies each completed line without letting an observer failure affect posting', async () => {
  const { service } = fixture();
  const counts = [];
  const onProgress = async count => { counts.push(count); throw new Error('observer failed'); };
  assert.deepEqual(await service().submit(invoice,draft,{ onProgress }), expected);
  assert.deepEqual(counts, [{ completedLines:1, totalLines:2 }, { completedLines:2, totalLines:2 }]);
});

test('a changed PDF or altered financial row stops a reserved attempt before remaining writes', async () => {
  const { fiscal,tables,events,state,service } = fixture();
  state.rejectLine = `${key}-2`;
  await assert.rejects(service().submit(invoice,draft));
  state.rejectLine = null;
  state.sourcePdf = wrongPdf;
  await assert.rejects(service().submit(invoice,draft), /PDF|DANFE/);
  state.sourcePdf = pdf;
  tables.LANCAMENTOS[0].fields.field_14 = 'ALTERADO';
  await assert.rejects(service().submit(invoice,draft), /diverg|alterad/i);
  assert.equal(tables.LANCAMENTOS.length, 1);
  assert.equal(fiscal.IDPEDIDO, null);
  assert.equal(events.filter(event => event === 'attach').length, 1);
});

test('keeps a large fiscal draft within the multiline reservation limit and reopens it intact', async () => {
  const { fiscal,state,service } = fixture();
  const largeDraft = { ...draft, description:'Material de construção. '.repeat(3500) };
  state.rejectLine = `${key}-2`;
  await assert.rejects(service().submit(invoice,largeDraft), /launch creation unavailable/);
  assert.ok(fiscal.NFEPROPOSTA.length < 63000);
  assert.deepEqual(await service().loadReservation(invoice), largeDraft);
  state.rejectLine = null;
  assert.deepEqual(await service().submit(invoice,largeDraft), expected);
});

test('reserves a reviewed NF-e with 990 distinct corrected lines and keeps all examples', async () => {
  const { fiscal,state,service } = fixture();
  const manyLines = { lines:Array.from({ length:990 }, (_, index) => ({ number:index + 1, account:'A', productId:'1296',
    stageId:'3121', quantity:'10', unitPrice:'9.81', adjustment:'0.00', discount:'0.00', date:'2026-11-08', dueDate:'2026-12-08' })) };
  const digest = value => createHash('sha256').update(value).digest('hex');
  const source = { lines:manyLines.lines.map(({number}) => ({
    number, code:digest('code'+number), description:digest('description'+number).repeat(2), unit:'UN',
  })) };
  const learnerInvoice = { ...invoice, learningIssuerHash:'b'.repeat(64) };
  const baseline = { lines:manyLines.lines.map(line => ({ ...line, productId:'' })) };
  state.learning = { scope:'a'.repeat(64), example:createNfeLearningExample(learnerInvoice,source,baseline,manyLines) };
  state.rejectAttachment = true;
  await assert.rejects(service().submit(invoice,manyLines), /attachment upload unavailable/);
  assert.match(fiscal.NFEPROPOSTA, /^gzip:/);
  assert.ok(fiscal.NFEPROPOSTA.length < 63000);
  assert.deepEqual(await service().loadReservation(invoice), manyLines);
  const reservation = JSON.parse(await decodeNfeStoredRecord(fiscal.NFEPROPOSTA));
  const saved = JSON.parse(await decodeNfeStoredRecord(reservation.learning.data));
  assert.equal(saved.lines.length, 990);
  assert.equal(saved.compact, true);
  const model = createNfeLearningModel([saved], learnerInvoice, source, { products:[{ id:'1296' }] });
  assert.equal(model.product(source.lines.at(-1)), '1296');
  assert.equal(model.product({ ...source.lines[0],description:'another product' }), '');
});

test('never replaces a different document already stored under the exact DANFE name', async () => {
  const { fiscal,tables,files,events,service } = fixture();
  const unrelated = await wrongPdf.arrayBuffer();
  files.set(pdfName, unrelated);
  await assert.rejects(service().submit(invoice,draft), /PDF.*diverge/);
  assert.equal(fiscal.IDPEDIDO, null);
  assert.equal(tables.LANCAMENTOS.length, 0);
  assert.deepEqual(files.get(pdfName), unrelated);
  assert.equal(events.includes('attach'), false);
});

test('leaves launches untouched when the PDF upload fails and resumes once it succeeds', async () => {
  const { fiscal,tables,events,state,service } = fixture();
  state.rejectAttachment = true;
  await assert.rejects(service().submit(invoice,draft), /attachment upload unavailable/);
  assert.equal(fiscal.IDPEDIDO, null);
  assert.equal(tables.LANCAMENTOS.length, 0);
  assert.deepEqual(events, ['reserve','NOTASPENDENTES:40']);
  state.rejectAttachment = false;
  assert.deepEqual(await service().submit(invoice,draft), expected);
});

test('a failed audit promotion leaves the note unlinked and resumes without repeating financial rows', async () => {
  const { fiscal,tables,events,state,service } = fixture();
  state.rejectPromotion = true;
  await assert.rejects(service().submit(invoice,draft), /promotion unavailable/);
  assert.equal(fiscal.IDPEDIDO, null);
  assert.equal(tables.LANCAMENTOS.length, 2);
  assert.equal(tables.NOTASPENDENTES[0].fields.NOTAFISCAL, 'PENDENTE');
  assert.equal(events.includes('link'), false);
  state.rejectPromotion = false;
  assert.deepEqual(await service().submit(invoice,draft), expected);
  assert.equal(tables.LANCAMENTOS.length, 2);
});

for (const [name, tamper] of [
  ['a changed plan digest', stored => { stored.planHash = 'f'.repeat(64); }],
  ['a changed line in the reviewed draft', stored => { stored.draft.lines[1].account = 'ALTERADA'; }],
  ['a missing fiscal line', stored => { stored.draft.lines.pop(); }],
]) {
  test(`rejects ${name} in a stored reservation before any further writes`, async () => {
    const { fiscal,tables,events,state,service } = fixture();
    state.rejectLine = `${key}-2`;
    await assert.rejects(service().submit(invoice,draft), /launch creation unavailable/);
    const stored = JSON.parse(fiscal.NFEPROPOSTA);
    tamper(stored);
    fiscal.NFEPROPOSTA = JSON.stringify(stored);
    const completed = [...events];
    state.rejectLine = null;
    await assert.rejects(service().submit(invoice,draft), /proposta.*reservad|reserva.*diverg/i);
    assert.equal(fiscal.IDPEDIDO, null);
    assert.equal(tables.LANCAMENTOS.length, 1);
    assert.deepEqual(events, completed);
  });
}

test('requires the financial unique indexes before reserving or creating records', async () => {
  const { fiscal,events,state,service } = fixture();
  state.withoutUniqueConstraint = 'NFELINHA';
  await assert.rejects(service().submit(invoice,draft), /NFELINHA/);
  assert.equal(fiscal.NFEPROPOSTA, null);
  assert.deepEqual(events, []);
});

test('a caller editing its local draft during preflight cannot change the submitted revision', async () => {
  const { tables,state,service } = fixture();
  const editable = structuredClone(draft);
  state.onDownload = () => { editable.lines[0].account = 'C'; };
  assert.deepEqual(await service().submit(invoice,editable), expected);
  assert.equal(tables.LANCAMENTOS[0].fields.field_14, 'A');
});

test('accepts SharePoint numeric and civil date representations of the same saved values', async () => {
  const { state,service } = fixture();
  state.normalizeFinancialReadback = fields => {
    if ('DATAPEDIDO' in fields) Object.assign(fields, { DATAPEDIDO:'2026-11-08T03:00:00Z', VALORTOTAL:'15.00' });
    if ('field_2' in fields) Object.assign(fields, { field_2:'2026-11-08', field_4:'2026-11-18T03:00:00Z', field_8:'1.000' });
  };
  assert.deepEqual(await service().submit(invoice,draft), expected);
});
for (const provision of [false, true]) {
  test(`${provision ? 'provision' : 'launch'} attaches the original invoice to every created financial item`, async () => {
    const h = fixture(provision);
    await h.service().submit(invoice, draft);
    for (const id of ['50','51']) assert.deepEqual(h.childFiles.get(id)?.get(pdfName), await pdf.arrayBuffer());
    await h.service().submit(invoice, draft);
    for (const id of ['50','51']) assert.equal(h.childFiles.get(id)?.size, 1);
  });
}
for (const provision of [false, true]) {
  test(`${provision ? 'provision' : 'launch'} resumes safely if an item invoice upload fails`, async () => {
    const h = fixture(provision);
    h.state.rejectChildAttachment = '50';
    await assert.rejects(h.service().submit(invoice, draft), /child attachment unavailable/);
    assert.ok(!h.fiscal.IDPEDIDO && !h.fiscal.NFEDESCRITIVO);
    h.state.rejectChildAttachment = null;
    await h.service().submit(invoice, draft);
    assert.equal(h.tables[provision ? 'PROVISÃO PGTOS' : 'LANCAMENTOS'].length, 2);
    for (const id of ['50','51']) assert.deepEqual(h.childFiles.get(id).get(pdfName), await pdf.arrayBuffer());
  });
}
