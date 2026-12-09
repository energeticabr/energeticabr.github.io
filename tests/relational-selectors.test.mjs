import assert from "node:assert/strict";
import test from "node:test";
import { createReviewForm, submitAndConfirm } from './helpers/edit-review-dom.mjs';

import { mapSharePointColumns, validateFormValues } from "../portal/data/column-mapper.js";
import { createSharePointRepository } from "../portal/data/sharepoint-repository.js";
import * as dynamicForm from "../portal/ui/dynamic-form.js";

const { formMarkup } = dynamicForm;

const lookupListId = "3f3da72d-4cbb-4d3c-96a6-90bcc9045e25";
const sourceListId = "d9ab61da-aa40-48d7-b4d5-cf8e52bbf1d7";
const site = Object.freeze({
  host: "energeticaltda.sharepoint.com",
  path: "/sites/energetica",
});
const personalSite = Object.freeze({
  host: "energeticaltda-my.sharepoint.com",
  path: "/personal/bernardonotini_energeticabr_com",
  readTransport: "rest",
  writeTransport: "rest",
});

for (const kind of ['lookup','powerapps']) test(`select-only ${kind} follows all Graph pages instead of truncating the options`, async () => {
  const next=`https://graph.microsoft.com/v1.0/sites/company-site/lists/${lookupListId}/items?$skiptoken=next`;
  const rows=(start,count)=>Array.from({length:count},(_,n)=>({id:String(start+n),fields:{Title:`Opção ${start+n}`}}));
  const graph=graphResponseSequence([
    {id:'company-site'},
    ...(kind==='powerapps'?[{value:[{id:lookupListId,displayName:'CLIENTES',list:{template:'genericList'}}]}]:[]),
    {value:[{name:'Title',indexed:true,text:{}}]},
    {value:rows(1,20),'@odata.nextLink':next},{value:rows(21,12)},
  ]);
  const repository=createSharePointRepository(graph,{company:site});
  const values=kind==='lookup'
    ? await repository.searchRelationshipOptions('company',sourceListId,{kind:'lookup',listId:lookupListId,displayField:'Title',multiple:false,resolvable:true},'',{browse:true})
    : await repository.searchPowerAppsOptions('company',{kind:'related',listName:'CLIENTES',valueField:'Title'},'',{}, {browse:true});
  assert.equal(values.length,32); assert.equal(values.at(-1).label,'Opção 32');
  assert.equal(graph.calls.at(-1)[0],next);
  const firstPage=graph.calls.find(([path])=>path.includes('/items?'))[0];
  assert.equal(new URL(firstPage,'https://graph.microsoft.com').searchParams.has('$filter'),false,
    'Opening an edit selector must browse its catalog without an empty-prefix predicate');
});

for(const kind of ['lookup','person']) test(`select-only ${kind} follows authorized REST pages`,async()=>{
  const collection=kind==='lookup'?`/_api/web/lists(guid'${lookupListId}')/items`:'/_api/web/siteusers';
  const next=`https://${personalSite.host}${personalSite.path}${collection}?$skiptoken=next`;
  const calls=[];
  const repository=createSharePointRepository(graphResponseSequence([]),{personal:personalSite},{restTransport:{async request(_config,path){
    calls.push(path);
    if(path.includes('/fields?'))return {value:[{InternalName:'Title',Title:'Nome',TypeAsString:'Text',Indexed:true}]};
    if(path===next)return {value:[kind==='lookup'?{ID:2,Title:'B'}:{Id:2,Title:'B',Email:'b@example.test'}]};
    return {value:[kind==='lookup'?{ID:1,Title:'A'}:{Id:1,Title:'A',Email:'a@example.test'}],'odata.nextLink':next};
  }}});
  const values=await repository.searchRelationshipOptions('personal',sourceListId,{kind,listId:lookupListId,displayField:'Title',multiple:false,resolvable:true,principalType:'peopleOnly'},'',{browse:true});
  assert.deepEqual(values.map(v=>v.id),[1,2]); assert.equal(calls.at(-1),next);
  const firstPage=calls.find(path=>path.includes(collection+'?'));
  assert.equal(new URL(firstPage,'https://example.test').searchParams.has('$filter'),false,
    'Opening a lookup or person selector must not issue startswith(field, empty)');
});

for (const term of ['mm', '8', 'aCo 8,0 mm']) test(`edit catalog searches every Graph page by fragment ${term}`, async () => {
  const next = `https://graph.microsoft.com/v1.0/sites/company-site/lists/${lookupListId}/items?$skiptoken=edit`;
  const products = Array.from({ length: 26 }, (_, i) => ({
    id: String(i + 1), fields: { Title: `VERGALHÃO DE AÇO 8.0MM TIPO ${i + 1}` },
  }));
  const graph = graphResponseSequence([
    { id: 'company-site' },
    { value: [{ id: lookupListId, displayName: 'PRODUTOS', list: { template: 'genericList' } }] },
    { value: ['Title', 'STATUS', 'FILIAL'].map(name => ({ name, indexed: true, text: {} })) },
    { value: [{ id: '40', fields: { Title: 'AREIA' } }, { id: '41', fields: { Title: null } }, ...products.slice(0, 18)], '@odata.nextLink': next },
    { value: products.slice(18) },
  ]);
  const repository = createSharePointRepository(graph, { company: site });
  const source = { kind: 'dependent', listName: 'PRODUTOS', valueField: 'Title',
    dependsOn: [{ fieldName: 'FILIAL', targetField: 'FILIAL' }],
    fixedFilters: [{ fieldName: 'STATUS', operator: 'eq', value: 'ATIVO' }],
  };
  const options = { browse: true, catalogCache: new Map() };
  const results = await repository.searchPowerAppsOptions('company', source, term, { FILIAL: 'OBRA TESTE' }, options);
  assert.deepEqual(results.map(option => option.label), products.map(item => item.fields.Title));
  const firstPage = graph.calls.find(([path]) => path.includes('/items?'))[0];
  assert.equal(new URL(firstPage, 'https://graph.microsoft.com').searchParams.get('$filter'),
    "fields/FILIAL eq 'OBRA TESTE' and fields/STATUS eq 'ATIVO'");
  assert.equal(graph.calls.at(-1)[0], next);
  const refined = await repository.searchPowerAppsOptions('company', source, 'TIPO 26', { FILIAL: 'OBRA TESTE' }, options);
  assert.deepEqual(refined.map(option => option.label), [products.at(-1).fields.Title]);
  assert.equal(graph.calls.filter(([path]) => path.includes('/items?')).length, 2, 'retyping uses the loaded pages');
});

test('edit people search accepts a fragment of email on a later REST page', async () => {
  const next = `https://${personalSite.host}${personalSite.path}/_api/web/siteusers?$skiptoken=edit`;
  const first = { Id: 1, Title: 'ANA PESSOA', Email: 'ana@example.test' };
  const second = { Id: 2, Title: 'OUTRA PESSOA', Email: 'outra8@example.test' };
  const repository = createSharePointRepository(graphResponseSequence([]), { personal: personalSite }, {
    restTransport: { async request(_config, path) {
      if (path === next) return { value: [second] };
      assert.equal(new URL(path, next).searchParams.has('$filter'), false);
      return { value: [first, { Id: 3, Title: '', Email: '' }], 'odata.nextLink': next };
    } },
  });
  const results = await repository.searchRelationshipOptions('personal', sourceListId, {
    kind: 'person', resolvable: true, principalType: 'peopleOnly',
  }, '8@example', { browse: true });
  assert.deepEqual(results.map(option => option.id), [2]);
});

test('edit lookup search skips unset labels and still finds options on later Graph pages', async () => {
  const next = `https://graph.microsoft.com/v1.0/sites/company-site/lists/${lookupListId}/items?$skiptoken=lookup`;
  const graph = graphResponseSequence([
    { id: 'company-site' },
    { value: [{ name: 'Title', indexed: true, text: {} }] },
    { value: [{ id: '1', fields: { Title: null } }], '@odata.nextLink': next },
    { value: [{ id: '2', fields: { Title: 'VERGALHÃO 8MM' } }, { id: '3', fields: { Title: 0 } }] },
  ]);
  const repository = createSharePointRepository(graph, { company: site });
  const relation = {
    kind: 'lookup', listId: lookupListId, displayField: 'Title', resolvable: true,
  };
  const options = { browse: true, catalogCache: new Map() };
  const search = async term => (await repository.searchRelationshipOptions('company', sourceListId, relation, term, options)).map(option => option.label);
  assert.deepEqual(await search('mm'), ['VERGALHÃO 8MM']);
  assert.deepEqual(await search('0'), ['0']);
});

test('edit product search keeps personal REST catalogs separate by supplier', async () => {
  const collection = `/_api/web/lists(guid'${lookupListId}')/items`;
  const next = `https://${personalSite.host}${personalSite.path}${collection}?$skiptoken=products`;
  const calls = [];
  const repository = createSharePointRepository(graphResponseSequence([]), { personal: personalSite }, {
    restTransport: { async request(_config, path) {
      if (path.startsWith('/_api/web/lists?')) return { value: [{ Id: lookupListId, Title: 'PRODUTOS', BaseTemplate: 100 }] };
      if (path.includes('/fields?')) return { value: ['Title', 'Fabricante', 'Descricao', 'ObservacaoLonga'].map(InternalName => ({
        InternalName, Title: InternalName, TypeAsString: InternalName === 'ObservacaoLonga' ? 'Note' : 'Text',
        Indexed: ['Title', 'Fabricante'].includes(InternalName),
      })) };
      assert.doesNotMatch(new URL(path, next).searchParams.get('$select') || '', /ObservacaoLonga/);
      calls.push(new URL(path, next).searchParams.get('$filter'));
      if (path === next) return { value: [{ ID: 2, Title: 'VERGALHÃO 8MM', Descricao: 'REFORÇO' }] };
      if (calls.at(-1) === "Fabricante eq 'A'") return { value: [{ ID: 1, Title: 'VERGALHÃO 20MM' }], 'odata.nextLink': next };
      return { value: [{ ID: 3, Title: 'CHAPA 10MM' }] };
    } },
  });
  const source = { kind: 'dependent', listName: 'PRODUTOS', valueField: 'Title', searchFields: ['Descricao', 'ObservacaoLonga'],
    dependsOn: [{ fieldName: 'FORNECEDOR', targetField: 'Fabricante' }],
  };
  const options = { browse: true, catalogCache: new Map() };
  const search = async (term, supplier) => (await repository.searchPowerAppsOptions('personal', source, term,
    { FORNECEDOR: supplier }, options)).map(option => option.value);
  assert.deepEqual(await search('mm', 'A'), ['VERGALHÃO 20MM', 'VERGALHÃO 8MM']);
  assert.deepEqual(await search('8', 'A'), ['VERGALHÃO 8MM']);
  assert.deepEqual(await search('reforco', 'A'), ['VERGALHÃO 8MM']);
  assert.deepEqual(await search('mm', 'B'), ['CHAPA 10MM']);
  assert.deepEqual(calls, ["Fabricante eq 'A'", null, "Fabricante eq 'B'"]);
});

test('edit lookup revalidates a selected ID even when the display name is unindexed', async () => {
  const graph = graphResponseSequence([
    { id: 'company-site' },
    { value: [{ name: 'Title', indexed: false, text: {} }] },
    { id: '26', fields: { Title: 'VERGALHÃO 8MM' } },
  ]);
  const repository = createSharePointRepository(graph, { company: site });
  const options = await repository.searchRelationshipOptions('company', sourceListId, {
    kind: 'lookup', listId: lookupListId, displayField: 'Title', resolvable: true,
  }, 'VERGALHÃO 8MM', { exactId: '26' });
  assert.deepEqual(options.map(option => option.id), [26]);
  assert.match(graph.calls.at(-1)[0], /\/items\/26\?/);
});

function graphResponseSequence(responses) {
  const calls = [];
  return {
    calls,
    async request(path, options = {}) {
      calls.push([path, options]);
      if (!responses.length) throw new Error(`Rota Graph inesperada: ${path}`);
      const next = responses.shift();
      if (next instanceof Error) throw next;
      return typeof next === "function" ? next(path, options) : next;
    },
  };
}

test('empty Power Apps browsing retains fixed and dependent restrictions', async () => {
  const graph = graphResponseSequence([
    { id:'company-site' },
    { value:[{ id:lookupListId,displayName:'CATÁLOGO',list:{template:'genericList'} }] },
    { value:['Title','FILIAL','STATUS'].map(name => ({ name,indexed:true,text:{} })) },
    { value:[{ id:'7',fields:{ Title:'OPÇÃO AUTORIZADA' } }] },
  ]);
  const repository = createSharePointRepository(graph,{company:site});
  const options = await repository.searchPowerAppsOptions('company',{
    kind:'dependent',listName:'CATÁLOGO',valueField:'Title',
    dependsOn:[{fieldName:'FILIAL',targetField:'FILIAL'}],
    fixedFilters:[{fieldName:'STATUS',operator:'eq',value:'ATIVO'}],
  },'',{FILIAL:'OBRA TESTE'},{browse:true});
  assert.deepEqual(options.map(option => option.value),['OPÇÃO AUTORIZADA']);
  const filter = new URL(graph.calls.at(-1)[0],'https://graph.microsoft.com').searchParams.get('$filter');
  assert.equal(filter,"fields/FILIAL eq 'OBRA TESTE' and fields/STATUS eq 'ATIVO'");
});

test("metadados Graph preservam a relação necessária ao seletor nominal", () => {
  const mapped = mapSharePointColumns([
    {
      name: "CLIENTE",
      displayName: "Cliente",
      required: true,
      lookup: { listId: lookupListId, columnName: "Title", allowMultipleValues: false },
    },
    {
      name: "RESPONSAVEL",
      displayName: "Responsável",
      personOrGroup: { allowMultipleSelection: false, chooseFromType: "peopleOnly" },
    },
  ], { id: "pedidos" });

  assert.deepEqual(mapped[0].relation, {
    kind: "lookup",
    listId: lookupListId,
    displayField: "Title",
    multiple: false,
    resolvable: true,
  });
  assert.deepEqual(mapped[1].relation, {
    kind: "person",
    listId: "",
    displayField: "Title",
    multiple: false,
    principalType: "peopleOnly",
    resolvable: true,
  });
});

test("lookup sem lista relacionada ou relação múltipla falha fechado antes do envio", () => {
  const mapped = mapSharePointColumns([
    { name: "CLIENTE", displayName: "Cliente", lookup: { columnName: "Title" } },
    { name: "APROVADORES", displayName: "Aprovadores", personOrGroup: { allowMultipleSelection: true } },
    { name: "GRUPO", displayName: "Grupo", personOrGroup: { chooseFromType: "peopleAndGroups" } },
  ], {});

  assert.equal(mapped[0].relation.resolvable, false);
  assert.equal(mapped[1].relation.resolvable, false);
  assert.equal(mapped[2].relation.resolvable, false);
  const validation = validateFormValues({ CLIENTE: "__UNRESOLVED__", APROVADORES: "__UNRESOLVED__", GRUPO: "__UNRESOLVED__" }, mapped, {}, { mode: "create" });
  assert.match(validation.errors.CLIENTE, /selecione.*Cliente/i);
  assert.match(validation.errors.APROVADORES, /selecione.*Aprovadores/i);
  assert.match(validation.errors.GRUPO, /selecione.*Grupo/i);
  assert.deepEqual(validation.fields, {});
});

test("formulário troca IDs digitáveis por combobox nominal acessível e mantém o ID oculto", () => {
  const markup = formMarkup({
    entity: { title: "Lançamentos" },
    columns: mapSharePointColumns([
      {
        name: "CLIENTE",
        displayName: "Cliente",
        required: true,
        lookup: { listId: lookupListId, columnName: "Title" },
      },
    ]),
    values: { CLIENTELookupId: 42, CLIENTELookupValue: "CONDOMÍNIO BANDEIRANTE" },
  });

  assert.match(markup, /role="combobox"/);
  assert.match(markup, /aria-autocomplete="list"/);
  assert.match(markup, /aria-controls="relation-CLIENTE-options"/);
  assert.match(markup, /role="listbox"/);
  assert.match(markup, /type="hidden" name="CLIENTE" value="42"/);
  assert.match(markup, /type="search"[^>]+value="CONDOMÍNIO BANDEIRANTE"/);
  assert.doesNotMatch(markup, /type="number" name="CLIENTE"/);
  assert.doesNotMatch(markup, /identificador.*SharePoint/i);
});

test("pesquisa lookup usa lista e campo dos metadados, autorização e um único lote de até 20", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ name: "Title", displayName: "Nome", indexed: true, text: {} }] },
    {
      value: [
        { id: "7", fields: { Title: "ANA ALMEIDA" } },
        { id: "9", fields: { Title: "ANA BEATRIZ" } },
      ],
    },
  ]);
  const repository = createSharePointRepository(graph, { company: site });
  const authorizations = [];
  repository.setAuthorizationProvider({
    async authorize(request) { authorizations.push(request); },
  });

  const options = await repository.searchRelationshipOptions("company", sourceListId, {
    kind: "lookup",
    listId: lookupListId,
    displayField: "Title",
    multiple: false,
    resolvable: true,
  }, "ana", { limit: 20 });

  assert.deepEqual(options, [
    { id: 7, label: "ANA ALMEIDA", secondary: "" },
    { id: 9, label: "ANA BEATRIZ", secondary: "" },
  ]);
  assert.equal(authorizations.some(call => call.action === "view" && call.listId === lookupListId), true);
  const searchPath = graph.calls.at(-1)[0];
  assert.match(searchPath, /%24top=20/);
  assert.match(decodeURIComponent(searchPath), /startswith\(fields\/Title,'ana'\)/);
  assert.equal(graph.calls.filter(([path]) => path.includes("/items?")).length, 1);
});

test("pesquisa lookup recusa coluna não indexada e continuação em vez de varrer a lista", async () => {
  const unindexedGraph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ name: "Title", indexed: false, text: {} }] },
  ]);
  const unindexedRepository = createSharePointRepository(unindexedGraph, { company: site });
  await assert.rejects(
    unindexedRepository.searchRelationshipOptions("company", sourceListId, {
      kind: "lookup", listId: lookupListId, displayField: "Title", multiple: false, resolvable: true,
    }, "ana"),
    /indexad[ao]/i,
  );
  assert.equal(unindexedGraph.calls.filter(([path]) => path.includes("/items?")).length, 0);

  const continuedGraph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ name: "Title", indexed: true, text: {} }] },
    {
      value: [{ id: "7", fields: { Title: "ANA" } }],
      "@odata.nextLink": `https://graph.microsoft.com/v1.0/sites/company-site/lists/${lookupListId}/items?$skiptoken=x`,
    },
  ]);
  const continuedRepository = createSharePointRepository(continuedGraph, { company: site });
  await assert.rejects(
    continuedRepository.searchRelationshipOptions("company", sourceListId, {
      kind: "lookup", listId: lookupListId, displayField: "Title", multiple: false, resolvable: true,
    }, "ana"),
    /refine/i,
  );
});

test("FILIAL Power Apps resolve opções fechadas e devolve apenas campos auxiliares solicitados", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "FILIAIS", list: { template: "genericList" } }] },
    { value: [{ name: "FILIAL", indexed: true, text: {} }, { name: "ID", indexed: true, number: {} }] },
    {
      value: [
        { id: "7", fields: { FILIAL: "MATRIZ", ID: 7 } },
        { id: "9", fields: { FILIAL: "MATRIZ NORTE", ID: 9 } },
      ],
    },
  ]);
  const repository = createSharePointRepository(graph, { company: site });
  const authorizations = [];
  repository.setAuthorizationProvider({
    async authorize(request) { authorizations.push(request); },
  });

  const options = await repository.searchPowerAppsOptions("company", {
    kind: "related",
    entityId: "filiais",
    listName: "FILIAIS",
    valueField: "FILIAL",
    additionalFields: ["ID"],
    formula: "=FILIAIS.FILIAL",
  }, "ma", {}, { limit: 20 });

  assert.deepEqual(options, [
    { value: "MATRIZ", label: "MATRIZ", data: { ID: 7 } },
    { value: "MATRIZ NORTE", label: "MATRIZ NORTE", data: { ID: 9 } },
  ]);
  assert.equal(authorizations.some(call => call.action === "view" && call.listId === lookupListId), true);
  const searchPath = decodeURIComponent(graph.calls.at(-1)[0]);
  assert.match(searchPath, /fields\(\$select=FILIAL,ID\)/);
  assert.match(searchPath, /startswith\(fields\/FILIAL,'ma'\)/);
  assert.equal(graph.calls.filter(([path]) => path.includes("/items?")).length, 1);
});

test("opções Power Apps do site pessoal usam dados e metadados REST quando o Graph não enumera a lista", async () => {
  const graph = graphResponseSequence([
    { id: "personal-site" },
    { value: [] },
  ]);
  const restCalls = [];
  const restTransport = {
    async request(config, path, options = {}) {
      restCalls.push({ config, path, options });
      if (path.startsWith("/_api/web/lists?")) {
        return { value: [{
          Id: lookupListId,
          Title: "FILIAIS",
          Hidden: false,
          BaseTemplate: 100,
          RootFolder: { ServerRelativeUrl: "/personal/bernardonotini_energeticabr_com/Lists/FILIAIS" },
        }] };
      }
      if (path.includes("/fields?")) {
        return { value: [
          { InternalName: "Title", Title: "FILIAL", Indexed: true, Hidden: false, ReadOnlyField: false, TypeAsString: "Text" },
          { InternalName: "LinkTitle", Title: "FILIAL", Indexed: false, Hidden: false, ReadOnlyField: true, TypeAsString: "Computed" },
        ] };
      }
      if (path.includes("/items?")) {
        return { value: [
          { ID: 1, Title: "000 - ESCRITÓRIO CENTRAL" },
          { ID: 2, Title: "002 - OURO PRETO" },
        ] };
      }
      throw new Error(`Rota REST inesperada: ${path}`);
    },
  };
  const repository = createSharePointRepository(graph, { personal: personalSite }, { restTransport });

  const options = await repository.searchPowerAppsOptions("personal", {
    kind: "related",
    listName: "FILIAIS",
    valueField: "FILIAL",
    displayFields: ["Title"],
    searchFields: ["Title"],
  }, "00", {}, { limit: 20 });

  assert.deepEqual(options, [
    { value: "000 - ESCRITÓRIO CENTRAL", label: "000 - ESCRITÓRIO CENTRAL" },
    { value: "002 - OURO PRETO", label: "002 - OURO PRETO" },
  ]);
  assert.equal(graph.calls.filter(([path]) => path.includes("/columns") || path.includes("/items?")).length, 0);
  assert.equal(restCalls.some(call => call.path.includes("/fields?")), true);
  assert.equal(restCalls.some(call => call.path.includes("/items?")), true);
  assert.equal(restCalls.filter(call => call.options.permission === "read").length, restCalls.length);
});

test("opções Power Apps REST aceitam primeiro lote limitado e validam nextLink sem segui-lo", async () => {
  const collectionPath = `/_api/web/lists(guid'${lookupListId}')/items`;
  const nextLink = `https://${personalSite.host}${personalSite.path}${collectionPath}?$skiptoken=next`;
  const restCalls = [];
  const repository = createSharePointRepository(graphResponseSequence([]), { personal: personalSite }, {
    restTransport: {
      async request(_config, path) {
        restCalls.push(path);
        if (path.startsWith("/_api/web/lists?")) return { value: [{ Id: lookupListId, Title: "FILIAIS", Hidden: false, BaseTemplate: 100 }] };
        if (path.includes("/fields?")) return { value: [{ InternalName: "Title", Title: "FILIAL", TypeAsString: "Text", Indexed: true }] };
        if (path.includes("/items?")) return { value: [{ ID: 1, Title: "000 - ESCRITÓRIO CENTRAL" }], "odata.nextLink": nextLink };
        throw new Error(`Rota REST inesperada: ${path}`);
      },
    },
  });

  const options = await repository.searchPowerAppsOptions("personal", {
    kind: "related",
    listName: "FILIAIS",
    valueField: "FILIAL",
    searchFields: ["Title"],
    displayFields: ["Title"],
  }, "", {}, { limit: 20 });

  assert.deepEqual(options, [{ value: "000 - ESCRITÓRIO CENTRAL", label: "000 - ESCRITÓRIO CENTRAL" }]);
  assert.equal(restCalls.filter(path => path.includes("/items?")).length, 1);
  assert.equal(restCalls.includes(nextLink), false);
});

test("opções Power Apps REST rejeitam nextLink fora da colecao autorizada", async () => {
  const repository = createSharePointRepository(graphResponseSequence([]), { personal: personalSite }, {
    restTransport: {
      async request(_config, path) {
        if (path.startsWith("/_api/web/lists?")) return { value: [{ Id: lookupListId, Title: "FILIAIS", Hidden: false, BaseTemplate: 100 }] };
        if (path.includes("/fields?")) return { value: [{ InternalName: "Title", Title: "FILIAL", TypeAsString: "Text", Indexed: true }] };
        return { value: [{ ID: 1, Title: "000 - ESCRITÓRIO CENTRAL" }], "odata.nextLink": `https://${personalSite.host}${personalSite.path}/_api/web/lists(guid'00000000-0000-0000-0000-000000000000')/items?$skiptoken=next` };
      },
    },
  });

  await assert.rejects(
    repository.searchPowerAppsOptions("personal", {
      kind: "related",
      listName: "FILIAIS",
      valueField: "FILIAL",
      searchFields: ["Title"],
      displayFields: ["Title"],
    }, ""),
    /nextLink|pagina[cç][aã]o|cursor|cole[cç][aã]o|destino/i,
  );
});

test("FILIAL ignora uma coluna técnica homônima antes de resolver a origem Power Apps", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "FILIAIS", list: { template: "genericList" } }] },
    {
      value: [
        { name: "FILIAL", displayName: "FILIAL", hidden: true, indexed: true, text: {} },
        { name: "Title", displayName: "FILIAL", indexed: true, text: {} },
      ],
    },
    { value: [{ id: "7", fields: { Title: "000 - ESCRITÓRIO CENTRAL" } }] },
  ]);
  const repository = createSharePointRepository(graph, { company: site });

  const options = await repository.searchPowerAppsOptions("company", {
    kind: "related",
    entityId: "filiais",
    listName: "FILIAIS",
    valueField: "FILIAL",
    displayFields: ["FILIAL"],
    searchFields: ["FILIAL"],
    formula: "=FILIAIS.FILIAL",
  }, "00", {}, { limit: 20 });

  assert.deepEqual(options, [{ value: "000 - ESCRITÓRIO CENTRAL", label: "000 - ESCRITÓRIO CENTRAL" }]);
  const searchPath = decodeURIComponent(graph.calls.at(-1)[0]);
  assert.match(searchPath, /fields\(\$select=Title\)/);
  assert.match(searchPath, /startswith\(fields\/Title,'00'\)/);
});

test("FILIAL resolve a coluna editável Title quando o Graph expõe LinkTitle homônimos somente leitura", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "FILIAIS", list: { template: "genericList" } }] },
    {
      value: [
        { name: "Title", displayName: "FILIAL", indexed: true, text: {} },
        { name: "LinkTitle", displayName: "FILIAL", readOnly: true, text: {} },
        { name: "LinkTitleNoMenu", displayName: "FILIAL", readOnly: true, text: {} },
        { name: "LinkTitle2", displayName: "FILIAL", readOnly: true, text: {} },
      ],
    },
    { value: [{ id: "7", fields: { Title: "000 - ESCRITÓRIO CENTRAL" } }] },
  ]);
  const repository = createSharePointRepository(graph, { company: site });

  const options = await repository.searchPowerAppsOptions("company", {
    kind: "related",
    listName: "FILIAIS",
    valueField: "FILIAL",
    displayFields: ["Title"],
    searchFields: ["Title"],
    formula: "=FILIAIS.FILIAL",
  }, "00", {}, { limit: 20 });

  assert.deepEqual(options, [{ value: "000 - ESCRITÓRIO CENTRAL", label: "000 - ESCRITÓRIO CENTRAL" }]);
  const searchPath = decodeURIComponent(graph.calls.at(-1)[0]);
  assert.match(searchPath, /fields\(\$select=Title\)/);
  assert.match(searchPath, /startswith\(fields\/Title,'00'\)/);
});

test("ETAPA resolve pelo rótulo do Power Apps para o nome interno real field_3", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "LANCAMENTOOBRA", list: { template: "genericList" } }] },
    {
      value: [
        { name: "field_3", displayName: "ETAPA", indexed: true, text: {} },
        { name: "FILIAL", displayName: "FILIAL", indexed: true, text: {} },
      ],
    },
    { value: [{ id: "11", fields: { field_3: "FUNDAÇÃO" } }] },
  ]);
  const repository = createSharePointRepository(graph, { company: site });

  const options = await repository.searchPowerAppsOptions("company", {
    kind: "dependent",
    listName: "LANCAMENTOOBRA",
    valueField: "ETAPA",
    dependsOn: [{ controlName: "COMBOBOXFILIAL", fieldName: "FILIAL", targetField: "FILIAL" }],
  }, "fu", { FILIAL: "002 - OURO PRETO" });

  assert.deepEqual(options, [{ value: "FUNDAÇÃO", label: "FUNDAÇÃO" }]);
  const searchPath = decodeURIComponent(graph.calls.at(-1)[0]);
  assert.match(searchPath, /fields\(\$select=field_3\)/);
  assert.match(searchPath, /startswith\(fields\/field_3,'fu'\)/);
});

test("ETAPA Power Apps aplica a dependência Title -> FILIAL na lista LANCAMENTOOBRA", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "LANCAMENTOOBRA", list: { template: "genericList" } }] },
    {
      value: [
        { name: "ETAPA", indexed: true, text: {} },
        { name: "FILIAL", indexed: true, text: {} },
      ],
    },
    { value: [{ id: "11", fields: { ETAPA: "FUNDAÇÃO" } }] },
  ]);
  const repository = createSharePointRepository(graph, { company: site });

  const options = await repository.searchPowerAppsOptions("company", {
    kind: "dependent",
    entityId: "lancamentos-de-obras",
    listName: "LANCAMENTOOBRA",
    valueField: "ETAPA",
    formula: "=Distinct(Filter(LANCAMENTOOBRA, FILIAL = COMBOBOXFILIAL.Selected.FILIAL), ETAPA)",
    dependsOn: [{ controlName: "COMBOBOXFILIAL", fieldName: "Title", targetField: "FILIAL" }],
  }, "fu", { Title: "MATRIZ" }, { limit: 20 });

  assert.deepEqual(options, [{ value: "FUNDAÇÃO", label: "FUNDAÇÃO" }]);
  const searchPath = graph.calls.at(-1)[0];
  const filter = new URLSearchParams(searchPath.split("?", 2)[1]).get("$filter");
  assert.match(filter, /startswith\(fields\/ETAPA,'fu'\)/);
  assert.match(filter, /fields\/FILIAL eq 'MATRIZ'/);
});

test("Graph usa literais numericos sem aspas e preserva escape dos filtros textuais", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "DOCUMENTOS", list: { template: "genericList" } }] },
    { value: [
      { name: "Title", indexed: true, text: {} },
      { name: "ID", indexed: true, number: {} },
      { name: "PARENTID", indexed: true, number: {} },
      { name: "ORDEM", indexed: true, number: {} },
      { name: "STATUS", indexed: true, text: {} },
    ] },
    { value: [{ id: "42", fields: { Title: "DOCUMENTO 42", ID: 42 } }] },
  ]);
  const repository = createSharePointRepository(graph, { company: site });

  await repository.searchPowerAppsOptions("company", {
    kind: "dependent",
    listName: "DOCUMENTOS",
    valueField: "ID",
    searchFields: ["Title"],
    displayFields: ["Title"],
    dependsOn: [{ fieldName: "DOCUMENTO", targetField: "PARENTID" }],
    fixedFilters: [
      { fieldName: "ORDEM", operator: "eq", value: 7.5 },
      { fieldName: "STATUS", operator: "eq", value: "D'ÁGUA" },
    ],
  }, "doc", { DOCUMENTO: "42" });

  const filter = new URLSearchParams(graph.calls.at(-1)[0].split("?", 2)[1]).get("$filter");
  assert.match(filter, /fields\/PARENTID eq 42(?:\s|$)/);
  assert.match(filter, /fields\/ORDEM eq 7\.5(?:\s|$)/);
  assert.match(filter, /fields\/STATUS eq 'D''ÁGUA'/);
  assert.doesNotMatch(filter, /fields\/(?:PARENTID|ORDEM) eq '/);
});

test("REST usa metadados para literais numericos e mantem texto escapado", async () => {
  const calls = [];
  const repository = createSharePointRepository(graphResponseSequence([]), { personal: personalSite }, {
    restTransport: {
      async request(_config, path) {
        calls.push(path);
        if (path.startsWith("/_api/web/lists?")) return { value: [{ Id: lookupListId, Title: "DOCUMENTOS", Hidden: false, BaseTemplate: 100 }] };
        if (path.includes("/fields?")) return { value: [
          { InternalName: "Title", Title: "Title", TypeAsString: "Text", Indexed: true },
          { InternalName: "ID", Title: "ID", TypeAsString: "Counter", Indexed: true },
          { InternalName: "PARENTID", Title: "PARENTID", TypeAsString: "Number", Indexed: true },
          { InternalName: "ORDEM", Title: "ORDEM", TypeAsString: "Number", Indexed: true },
          { InternalName: "STATUS", Title: "STATUS", TypeAsString: "Text", Indexed: true },
        ] };
        if (path.includes("/items?")) return { value: [{ ID: 42, Title: "DOCUMENTO 42" }] };
        throw new Error(`Rota REST inesperada: ${path}`);
      },
    },
  });

  await repository.searchPowerAppsOptions("personal", {
    kind: "dependent",
    listName: "DOCUMENTOS",
    valueField: "ID",
    searchFields: ["Title"],
    displayFields: ["Title"],
    dependsOn: [{ fieldName: "DOCUMENTO", targetField: "PARENTID" }],
    fixedFilters: [
      { fieldName: "ORDEM", operator: "eq", value: 7.5 },
      { fieldName: "STATUS", operator: "eq", value: "D'ÁGUA" },
    ],
  }, "doc", { DOCUMENTO: "42" });

  const request = new URL(calls.find(path => path.includes("/items?")), `https://${personalSite.host}${personalSite.path}`);
  const filter = request.searchParams.get("$filter");
  assert.match(filter, /PARENTID eq 42(?:\s|$)/);
  assert.match(filter, /ORDEM eq 7\.5(?:\s|$)/);
  assert.match(filter, /STATUS eq 'D''ÁGUA'/);
  assert.doesNotMatch(filter, /(?:PARENTID|ORDEM) eq '/);
});

test("provider omite dependencia opcional vazia e preserva filtros fixos", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "DESCRICAOMEDICOES", list: { template: "genericList" } }] },
    {
      value: [
        { name: "ID", indexed: true, number: {} },
        { name: "FORNECEDOR", indexed: true, text: {} },
        { name: "STATUS", indexed: true, text: {} },
        { name: "NUMEROCONTRATO", indexed: true, text: {} },
      ],
    },
    { value: [{ id: "11", fields: { ID: 11, FORNECEDOR: "FORNECEDOR A", STATUS: "ATIVO" } }] },
  ]);
  const repository = createSharePointRepository(graph, { company: site });

  const options = await repository.searchPowerAppsOptions("company", {
    kind: "dependent",
    listName: "DESCRICAOMEDICOES",
    valueField: "ID",
    dependsOn: [{
      controlName: "ContratoCombo",
      fieldName: "IDCONTRATO",
      targetField: "NUMEROCONTRATO",
      optional: true,
    }],
    fixedFilters: [{ fieldName: "STATUS", operator: "eq", value: "ATIVO" }],
    searchFields: ["Display"],
    displayFields: ["Display"],
    computedFields: [{
      fieldName: "Display",
      parts: [
        { kind: "field", fieldName: "ID" },
        { kind: "literal", value: " - " },
        { kind: "field", fieldName: "FORNECEDOR" },
      ],
    }],
  }, "fo", {});

  assert.deepEqual(options, [{ value: "11", label: "11 - FORNECEDOR A" }]);
  const filter = new URLSearchParams(graph.calls.at(-1)[0].split("?", 2)[1]).get("$filter");
  assert.match(filter, /fields\/STATUS eq 'ATIVO'/);
  assert.doesNotMatch(filter, /NUMEROCONTRATO/);
});

test("provider aplica transformacao split-first comprovada na dependencia", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "LINHACONTRATO", list: { template: "genericList" } }] },
    {
      value: [
        { name: "ID", indexed: true, number: {} },
        { name: "ATIVIDADE", indexed: true, text: {} },
        { name: "IDCONTRATO", indexed: true, text: {} },
      ],
    },
    { value: [{ id: "12", fields: { ID: 12, ATIVIDADE: "FUNDAÇÃO", IDCONTRATO: "34" } }] },
  ]);
  const repository = createSharePointRepository(graph, { company: site });

  const options = await repository.searchPowerAppsOptions("company", {
    kind: "dependent",
    listName: "LINHACONTRATO",
    valueField: "ID",
    dependsOn: [{
      controlName: "ContratoCombo",
      fieldName: "IDCONTRATO",
      targetField: "IDCONTRATO",
      transform: { kind: "split-first", separator: " - " },
    }],
    searchFields: ["ATIVIDADE"],
    displayFields: ["ATIVIDADE"],
  }, "fu", { IDCONTRATO: "34 - CONTRATO A" });

  assert.deepEqual(options, [{ value: "12", label: "FUNDAÇÃO" }]);
  const filter = new URLSearchParams(graph.calls.at(-1)[0].split("?", 2)[1]).get("$filter");
  assert.match(filter, /fields\/IDCONTRATO eq '34'/);
  assert.doesNotMatch(filter, /CONTRATO A/);
});

test("provider Power Apps aplica filtros fixos e campos de busca comprovados", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "FILIAIS", list: { template: "genericList" } }] },
    {
      value: [
        { name: "FILIAL", displayName: "FILIAL", indexed: true, text: {} },
        { name: "STATUS", displayName: "STATUS", indexed: true, text: {} },
      ],
    },
    { value: [{ id: "7", fields: { FILIAL: "MATRIZ", STATUS: "ATIVO" } }] },
  ]);
  const repository = createSharePointRepository(graph, { company: site });

  const options = await repository.searchPowerAppsOptions("company", {
    kind: "filtered-list",
    listName: "FILIAIS",
    valueField: "FILIAL",
    fixedFilters: [{ fieldName: "STATUS", operator: "eq", value: "ATIVO" }],
    searchFields: ["FILIAL"],
    displayFields: ["FILIAL"],
  }, "ma");

  assert.deepEqual(options, [{ value: "MATRIZ", label: "MATRIZ" }]);
  const searchPath = graph.calls.at(-1)[0];
  const filter = new URLSearchParams(searchPath.split("?", 2)[1]).get("$filter");
  assert.match(filter, /startswith\(fields\/FILIAL,'ma'\)/);
  assert.match(filter, /fields\/STATUS eq 'ATIVO'/);
});

test("provider Power Apps aplica StartsWith fixo comprovado", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "FORNECEDORES", list: { template: "genericList" } }] },
    {
      value: [
        { name: "CADASTRO", indexed: true, text: {} },
        { name: "TELEFONE", indexed: true, text: {} },
      ],
    },
    { value: [{ id: "7", fields: { CADASTRO: "FORNECEDOR A", TELEFONE: "5537999999999" } }] },
  ]);
  const repository = createSharePointRepository(graph, { company: site });

  const options = await repository.searchPowerAppsOptions("company", {
    kind: "filtered-list",
    listName: "FORNECEDORES",
    valueField: "CADASTRO",
    fixedFilters: [{ fieldName: "TELEFONE", operator: "starts-with", value: "55" }],
    searchFields: ["CADASTRO"],
    displayFields: ["CADASTRO"],
  }, "fo");

  assert.deepEqual(options, [{ value: "FORNECEDOR A", label: "FORNECEDOR A" }]);
  const filter = new URLSearchParams(graph.calls.at(-1)[0].split("?", 2)[1]).get("$filter");
  assert.match(filter, /startswith\(fields\/TELEFONE,'55'\)/);
});

test("provider Power Apps preserva grupos booleanos fixos unidos por ou", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "FORNECEDORES", list: { template: "genericList" } }] },
    {
      value: [
        { name: "CADASTRO", indexed: true, text: {} },
        { name: "FILIAL", indexed: true, text: {} },
        { name: "TIPO", indexed: true, text: {} },
        { name: "STATUS", indexed: true, text: {} },
      ],
    },
    { value: [{ id: "7", fields: { CADASTRO: "BERNARDO" } }] },
  ]);
  const repository = createSharePointRepository(graph, { company: site });

  const options = await repository.searchPowerAppsOptions("company", {
    kind: "filtered-list",
    listName: "FORNECEDORES",
    valueField: "CADASTRO",
    fixedFilterGroups: [
      [
        { fieldName: "FILIAL", operator: "eq", value: "000 - ESCRITÓRIO CENTRAL" },
        { fieldName: "TIPO", operator: "eq", value: "MÃO DE OBRA" },
        { fieldName: "STATUS", operator: "eq", value: "ATIVO" },
      ],
      [{ fieldName: "CADASTRO", operator: "eq", value: "BERNARDO" }],
    ],
    searchFields: ["CADASTRO"],
    displayFields: ["CADASTRO"],
  }, "be");

  assert.deepEqual(options, [{ value: "BERNARDO", label: "BERNARDO" }]);
  const filter = new URLSearchParams(graph.calls.at(-1)[0].split("?", 2)[1]).get("$filter");
  assert.match(filter, /\(fields\/FILIAL eq '000 - ESCRITÓRIO CENTRAL' and fields\/TIPO eq 'MÃO DE OBRA' and fields\/STATUS eq 'ATIVO'\) or \(fields\/CADASTRO eq 'BERNARDO'\)/);
});

test("provider resolve nome Power Apps com espaço pela allowlist dos metadados", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "FORMAPAGAMENTO", list: { template: "genericList" } }] },
    {
      value: [{
        name: "FORMA_x0020_PGTO",
        displayName: "FORMA PGTO",
        indexed: true,
        text: {},
      }],
    },
    { value: [{ id: "7", fields: { FORMA_x0020_PGTO: "PIX" } }] },
  ]);
  const repository = createSharePointRepository(graph, { company: site });

  const options = await repository.searchPowerAppsOptions("company", {
    kind: "related",
    listName: "FORMAPAGAMENTO",
    valueField: "FORMA PGTO",
    searchFields: ["FORMA PGTO"],
    displayFields: ["FORMA PGTO"],
  }, "pi");

  assert.deepEqual(options, [{ value: "PIX", label: "PIX" }]);
  const searchPath = decodeURIComponent(graph.calls.at(-1)[0]);
  assert.match(searchPath, /FORMA_x0020_PGTO/);
  assert.doesNotMatch(searchPath, /fields\/FORMA PGTO/);
});

test("provider monta rótulo AddColumns apenas com campos comprovados", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "LANCAMENTOCOMPRAS", list: { template: "genericList" } }] },
    {
      value: [
        { name: "ID", displayName: "ID", indexed: true, number: {} },
        { name: "NOME", displayName: "NOME", indexed: true, text: {} },
      ],
    },
    { value: [{ id: "7", fields: { ID: 7, NOME: "CLIENTE" } }] },
  ]);
  const repository = createSharePointRepository(graph, { company: site });

  const options = await repository.searchPowerAppsOptions("company", {
    kind: "related",
    listName: "LANCAMENTOCOMPRAS",
    valueField: "ID",
    searchFields: ["Exibir"],
    displayFields: ["Exibir"],
    computedFields: [{
      fieldName: "Exibir",
      parts: [
        { kind: "field", fieldName: "ID" },
        { kind: "literal", value: " - " },
        { kind: "field", fieldName: "NOME" },
      ],
    }],
  }, "cl");

  assert.deepEqual(options, [{ value: "7", label: "7 - CLIENTE" }]);
  const filter = new URLSearchParams(graph.calls.at(-1)[0].split("?", 2)[1]).get("$filter");
  assert.match(filter, /startswith\(fields\/NOME,'cl'\)/);
  assert.doesNotMatch(filter, /fields\/ID/);
});

test("provider monta fallback literal comprovado em rótulo AddColumns", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "LANCAMENTOCOMPRAS", list: { template: "genericList" } }] },
    {
      value: [
        { name: "ID", indexed: true, number: {} },
        { name: "NOME", indexed: true, text: {} },
        { name: "MOTIVOBAIXA", indexed: true, text: {} },
      ],
    },
    {
      value: [
        { id: "7", fields: { ID: 7, NOME: "CLIENTE A", MOTIVOBAIXA: "" } },
        { id: "8", fields: { ID: 8, NOME: "CLIENTE B", MOTIVOBAIXA: "RESCINDIDO" } },
      ],
    },
  ]);
  const repository = createSharePointRepository(graph, { company: site });

  const options = await repository.searchPowerAppsOptions("company", {
    kind: "related",
    listName: "LANCAMENTOCOMPRAS",
    valueField: "ID",
    searchFields: ["Exibir"],
    displayFields: ["Exibir"],
    computedFields: [{
      fieldName: "Exibir",
      parts: [
        { kind: "field", fieldName: "ID" },
        { kind: "literal", value: " - " },
        { kind: "field", fieldName: "NOME" },
        { kind: "literal", value: " - " },
        { kind: "field-fallback", fieldName: "MOTIVOBAIXA", value: "CONTRATO ATIVO" },
      ],
    }],
  }, "cl");

  assert.deepEqual(options, [
    { value: "7", label: "7 - CLIENTE A - CONTRATO ATIVO" },
    { value: "8", label: "8 - CLIENTE B - RESCINDIDO" },
  ]);
});

test("provider Power Apps falha fechado antes da rede para origem ou dependência não comprovada", async () => {
  const graph = graphResponseSequence([]);
  const repository = createSharePointRepository(graph, { company: site });

  await assert.rejects(
    repository.searchPowerAppsOptions("company", {
      kind: "unresolved",
      listName: null,
      valueField: null,
      formula: "=ColecaoLocalSemOrigem",
    }, "ab"),
    /não pode ser resolvida|comprovada/i,
  );
  await assert.rejects(
    repository.searchPowerAppsOptions("company", {
      kind: "dependent",
      listName: "LANCAMENTOOBRA",
      valueField: "ETAPA",
      dependsOn: [{ controlName: "COMBOBOXFILIAL", fieldName: "Title" }],
    }, "fu", { Title: "MATRIZ" }),
    /dependência.*comprovada|campo de destino/i,
  );
  assert.equal(graph.calls.length, 0);
});

test("pesquisa de pessoa usa usuários do site SharePoint sem criar conta nem alterar Microsoft", async () => {
  const restCalls = [];
  const graph = graphResponseSequence([{ id: "company-site" }]);
  const repository = createSharePointRepository(graph, { company: site }, {
    restTransport: {
      async request(config, path, options) {
        restCalls.push([config, path, options]);
        return {
          value: [
            { Id: 13, Title: "ANA SILVA", Email: "ana@energeticabr.com", LoginName: "i:0#.f|membership|ana@energeticabr.com" },
          ],
          "odata.nextLink": `https://${site.host}${site.path}/_api/web/siteusers?$skiptoken=next`,
        };
      },
    },
  });
  const authorizations = [];
  repository.setAuthorizationProvider({ async authorize(request) { authorizations.push(request); } });

  const options = await repository.searchRelationshipOptions("company", sourceListId, {
    kind: "person", listId: "", displayField: "Title", multiple: false, resolvable: true,
  }, "ana", { limit: 10 });

  assert.deepEqual(options, [{ id: 13, label: "ANA SILVA", secondary: "ana@energeticabr.com" }]);
  assert.equal(authorizations.some(call => call.action === "view" && call.listId === sourceListId), true);
  assert.equal(restCalls.length, 1);
  assert.notEqual(restCalls[0][1], `https://${site.host}${site.path}/_api/web/siteusers?$skiptoken=next`);
  assert.match(decodeURIComponent(restCalls[0][1]), /\/_api\/web\/siteusers\?/);
  assert.match(decodeURIComponent(restCalls[0][1]), /\$top=10/);
  assert.equal(restCalls[0][2].method, "GET");
  assert.equal(restCalls[0][2].body, undefined);
});

test("repositório não confia em relação de grupo marcada artificialmente como resolvível", async () => {
  let restCalls = 0;
  const repository = createSharePointRepository(graphResponseSequence([]), { company: site }, {
    restTransport: { async request() { restCalls += 1; return { value: [] }; } },
  });

  await assert.rejects(
    repository.searchRelationshipOptions("company", sourceListId, {
      kind: "person",
      listId: "",
      displayField: "Title",
      multiple: false,
      principalType: "peopleAndGroups",
      resolvable: true,
    }, "ana"),
    /pessoa individual|peopleOnly/i,
  );
  assert.equal(restCalls, 0);
});

test("controlador relacional aplica debounce, cancela a consulta anterior e ignora resposta obsoleta", async () => {
  const calls = [];
  const states = [];
  let releaseFirst;
  const firstStarted = new Promise(resolve => { releaseFirst = resolve; });
  const controller = dynamicForm.createRelationshipSearchController({
    debounceMs: 5,
    minLength: 2,
    limit: 20,
    onState(state) { states.push(state); },
    async search(term, { signal, limit }) {
      calls.push({ term, signal, limit });
      if (term === "an") {
        releaseFirst();
        await new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(new DOMException("cancelada", "AbortError")), { once: true }));
      }
      return [{ id: term === "ana" ? 7 : 8, label: term.toUpperCase(), secondary: "" }];
    },
  });

  controller.input("an");
  await firstStarted;
  controller.input("ana");
  assert.equal(calls[0].signal.aborted, true);
  await new Promise(resolve => setTimeout(resolve, 20));

  assert.deepEqual(calls.map(call => [call.term, call.limit]), [["an", 20], ["ana", 20]]);
  assert.deepEqual(states.at(-1).options, [{ id: 7, label: "ANA", secondary: "" }]);
  assert.equal(states.at(-1).status, "ready");
  controller.dispose();
});

test("controlador não consulta texto curto e falha fechado quando a relação não resolve", async () => {
  let calls = 0;
  const states = [];
  const controller = dynamicForm.createRelationshipSearchController({
    debounceMs: 0,
    minLength: 2,
    onState(state) { states.push(state); },
    async search() { calls += 1; throw new Error("Lista relacionada indisponível"); },
  });

  controller.input("a");
  await new Promise(resolve => setTimeout(resolve, 1));
  assert.equal(calls, 0);
  assert.equal(states.at(-1).status, "too-short");

  controller.input("ana");
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(calls, 1);
  assert.equal(states.at(-1).status, "error");
  assert.match(states.at(-1).message, /indisponível/i);
  assert.deepEqual(states.at(-1).options, []);
  controller.dispose();
});

test("provider Power Apps usa campo exibido indexado quando o SearchField original não pode ser indexado", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "DESCRICAOMEDICOES", list: { template: "genericList" } }] },
    {
      value: [
        { name: "ID", indexed: true, number: {} },
        { name: "FORNECEDOR", indexed: true, text: {} },
        { name: "ASSINATURA", indexed: false, text: {} },
      ],
    },
    { value: [{ id: "7", fields: { ID: 7, FORNECEDOR: "FORNECEDOR A" } }] },
  ]);
  const repository = createSharePointRepository(graph, { company: site });

  const options = await repository.searchPowerAppsOptions("company", {
    kind: "related",
    listName: "DESCRICAOMEDICOES",
    valueField: "ID",
    searchFields: ["ASSINATURA"],
    displayFields: ["Exibir"],
    computedFields: [{
      fieldName: "Exibir",
      parts: [
        { kind: "field", fieldName: "ID" },
        { kind: "literal", value: " - " },
        { kind: "field", fieldName: "FORNECEDOR" },
      ],
    }],
  }, "for");

  assert.deepEqual(options, [{ value: "7", label: "7 - FORNECEDOR A" }]);
  const filter = new URLSearchParams(graph.calls.at(-1)[0].split("?", 2)[1]).get("$filter");
  assert.match(filter, /startswith\(fields\/FORNECEDOR,'for'\)/);
  assert.doesNotMatch(filter, /ASSINATURA/);
});

test("pesquisa Power Apps prioriza o nome interno quando Title possui o mesmo nome de exibição", async () => {
  const graph = graphResponseSequence([
    { id: "company-site" },
    { value: [{ id: lookupListId, displayName: "FORNECEDORES", list: { template: "genericList" } }] },
    {
      value: [
        { name: "Title", displayName: "CADASTRO", indexed: true, text: {} },
        { name: "CADASTRO", displayName: "NOME FANTASIA", indexed: true, text: {} },
      ],
    },
    { value: [{ id: "7", fields: { CADASTRO: "FORNECEDOR A" } }] },
  ]);
  const repository = createSharePointRepository(graph, { company: site });

  const options = await repository.searchPowerAppsOptions("company", {
    kind: "related",
    listName: "FORNECEDORES",
    valueField: "CADASTRO",
    searchFields: ["CADASTRO"],
    displayFields: ["CADASTRO"],
  }, "f");

  assert.deepEqual(options, [{ value: "FORNECEDOR A", label: "FORNECEDOR A" }]);
  assert.match(decodeURIComponent(graph.calls.at(-1)[0]), /startswith\(fields\/CADASTRO,'f'\)/);
});

test("controlador relacional carrega opções ao abrir e filtra a partir de uma letra", async () => {
  const calls = [];
  const states = [];
  const controller = dynamicForm.createRelationshipSearchController({
    debounceMs: 0,
    minLength: 1,
    allowEmpty: true,
    onState(state) { states.push(state); },
    async search(term) {
      calls.push(term);
      return [{ id: 1, label: term ? "FILIAL A" : "FILIAL A - OPÇÕES INICIAIS", secondary: "" }];
    },
  });

  controller.input("");
  await new Promise(resolve => setTimeout(resolve, 5));
  controller.input("f");
  await new Promise(resolve => setTimeout(resolve, 5));

  assert.deepEqual(calls, ["", "f"]);
  assert.equal(states.at(-1).status, "ready");
  assert.equal(states.at(-1).options[0].label, "FILIAL A");
  controller.dispose();
});

test("controlador Power Apps filtra opções fechadas a partir de uma letra", async () => {
  const calls = [];
  const controller = dynamicForm.createPowerAppsOptionSearchController({
    debounceMs: 0,
    minLength: 1,
    async search(term) {
      calls.push(term);
      return [{ value: "000", label: "000 - ESCRITÓRIO CENTRAL" }];
    },
  });

  controller.input("e");
  await new Promise(resolve => setTimeout(resolve, 5));

  assert.deepEqual(calls, ["e"]);
  controller.dispose();
});

function relationshipFormFixture(initial = {}) {
  const listeners = new Map();
  const hidden = createReviewForm().ownerDocument.createElement('input');
  hidden.name = 'CLIENTE'; hidden.value = String(initial.id || '');
  const search = {
    value: String(initial.label || ""),
    disabled: false,
    dataset: { relationSearch: "CLIENTE" },
    attributes: new Map(),
    addEventListener(name, listener) { listeners.set(`search:${name}`, listener); },
    removeEventListener(name) { listeners.delete(`search:${name}`); },
    setAttribute(name, value) { this.attributes.set(name, value); },
  };
  const status = { textContent: "" };
  const listbox = {
    innerHTML: "",
    hidden: true,
    addEventListener(name, listener) { listeners.set(`list:${name}`, listener); },
    removeEventListener(name) { listeners.delete(`list:${name}`); },
  };
  const container = {
    dataset: { relationField: "CLIENTE" },
    querySelector(selector) {
      return ({
        "[data-relation-search]": search,
        "[data-relation-value]": hidden,
        "[data-relation-status]": status,
        "[data-relation-options]": listbox,
      })[selector] || null;
    },
  };
  const save = { disabled: false, textContent: "Salvar registro" };
  const cancel = {
    disabled: false,
    addEventListener(name, listener) { listeners.set(`cancel:${name}`, listener); },
    removeEventListener(name) { listeners.delete(`cancel:${name}`); },
  };
  const errors = { textContent: "", hidden: true };
  const form = createReviewForm({
    attributes: new Map(),
    elements: {
      namedItem(name) { return name === "CLIENTE" ? hidden : null; },
      [Symbol.iterator]() { return [hidden, search, save, cancel][Symbol.iterator](); },
    },
    reportValidity() { return true; },
    setAttribute(name, value) { this.attributes.set(name, value); },
    querySelectorAll(selector) { return selector === "[data-relation-field]" ? [container] : []; },
    addEventListener(name, listener) { listeners.set(`form:${name}`, listener); },
    removeEventListener(name) { listeners.delete(`form:${name}`); },
  });
  const root = {
    innerHTML: "",
    querySelector(selector) {
      return ({
        "[data-dynamic-form]": form,
        "[data-form-save]": save,
        "[data-form-cancel]": cancel,
        "[data-form-errors]": errors,
        "[data-form-reload-conflict]": null,
      })[selector] || null;
    },
  };
  return {
    root, hidden, search, status, listbox, errors,
    input(value) { search.value = value; return listeners.get("search:input")?.({ target: search }); },
    choose(index) {
      return listeners.get("list:click")?.({
        target: { closest() { return { dataset: { relationOption: String(index) } }; } },
      });
    },
    submit() { return submitAndConfirm(form, () => listeners.get("form:submit")?.({ preventDefault() {} })); },
  };
}

test("formulário pesquisa por nome, seleciona uma opção e envia somente LookupId", async () => {
  const fixture = relationshipFormFixture();
  const submissions = [];
  const columns = mapSharePointColumns([{
    name: "CLIENTE",
    displayName: "Cliente",
    required: true,
    lookup: { listId: lookupListId, columnName: "Title" },
  }], {});
  const controller = dynamicForm.renderDynamicForm(fixture.root, {
    entity: {}, columns, relationshipDebounceMs: 0,
    async relationshipSearch(column, term, options) {
      assert.equal(column.name, "CLIENTE");
      assert.equal(term, "ana");
      assert.equal(options.limit, 20);
      return [{ id: 7, label: "ANA ALMEIDA", secondary: "UNIDADE 101" }];
    },
    async onSubmit(fields, rawValues, labels) { submissions.push({ fields, rawValues, labels }); },
  });

  fixture.input("ana");
  assert.equal(fixture.hidden.value, "__UNRESOLVED__");
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.match(fixture.listbox.innerHTML, /ANA ALMEIDA/);
  assert.match(fixture.listbox.innerHTML, /UNIDADE 101/);
  fixture.choose(0);
  assert.equal(fixture.hidden.value, "7");
  assert.equal(fixture.search.value, "ANA ALMEIDA");

  await fixture.submit();
  assert.deepEqual(submissions, [{
    fields: { CLIENTELookupId: 7 },
    rawValues: { CLIENTE: "7" },
    labels: { CLIENTE: "ANA ALMEIDA" },
  }]);
  controller.cleanup();
});

test("formulário em edição preserva lookup atual como opção fechada já selecionada", async () => {
  const fixture = relationshipFormFixture({ id: 42, label: "CONDOMÍNIO BANDEIRANTE" });
  const submissions = [];
  const columns = mapSharePointColumns([{
    name: "CLIENTE",
    displayName: "Cliente",
    required: true,
    lookup: { listId: lookupListId, columnName: "Title" },
  }], {});
  const controller = dynamicForm.renderDynamicForm(fixture.root, {
    entity: {},
    columns,
    mode: "edit",
    values: { CLIENTELookupId: 42, CLIENTELookupValue: "CONDOMÍNIO BANDEIRANTE" },
    relationshipLabels: { CLIENTE: "CONDOMÍNIO BANDEIRANTE" },
    async relationshipSearch() { throw new Error("não deve pesquisar para manter a seleção atual"); },
    async onSubmit(fields) { submissions.push(fields); },
  });

  await fixture.submit();

  assert.deepEqual(submissions, [{ CLIENTELookupId: 42 }]);
  controller.cleanup();
});

test("formulário não envia texto digitado quando a relação falha ou não foi selecionada", async () => {
  const fixture = relationshipFormFixture();
  let submissions = 0;
  const columns = mapSharePointColumns([{
    name: "CLIENTE",
    displayName: "Cliente",
    required: false,
    lookup: { listId: lookupListId, columnName: "Title" },
  }], {});
  const controller = dynamicForm.renderDynamicForm(fixture.root, {
    entity: {}, columns, relationshipDebounceMs: 0,
    async relationshipSearch() { throw new Error("Lista relacionada sem acesso"); },
    async onSubmit() { submissions += 1; },
  });

  fixture.input("ana");
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.match(fixture.status.textContent, /sem acesso/i);
  await fixture.submit();
  assert.equal(submissions, 0);
  assert.match(fixture.errors.textContent, /selecione.*Cliente/i);
  controller.cleanup();
});

test("formulário bloqueia CLIENTE=999 adulterado no DOM depois de uma seleção autorizada", async () => {
  const fixture = relationshipFormFixture();
  let submissions = 0;
  const columns = mapSharePointColumns([{
    name: "CLIENTE",
    displayName: "Cliente",
    required: true,
    lookup: { listId: lookupListId, columnName: "Title" },
  }], {});
  const controller = dynamicForm.renderDynamicForm(fixture.root, {
    entity: {}, columns, relationshipDebounceMs: 0,
    async relationshipSearch() { return [{ id: 7, label: "ANA ALMEIDA", secondary: "" }]; },
    async onSubmit() { submissions += 1; },
  });

  fixture.input("ana");
  await new Promise(resolve => setTimeout(resolve, 5));
  fixture.choose(0);
  fixture.hidden.value = "999";
  await fixture.submit();

  assert.equal(submissions, 0);
  assert.match(fixture.errors.textContent, /seleção.*Cliente.*não corresponde|Cliente.*seleção/i);
  controller.cleanup();
});

test("formulário bloqueia texto relacional alterado depois da opção autorizada", async () => {
  const fixture = relationshipFormFixture();
  let submissions = 0;
  const columns = mapSharePointColumns([{
    name: "CLIENTE",
    displayName: "Cliente",
    required: true,
    lookup: { listId: lookupListId, columnName: "Title" },
  }], {});
  const controller = dynamicForm.renderDynamicForm(fixture.root, {
    entity: {}, columns, relationshipDebounceMs: 0,
    async relationshipSearch() { return [{ id: 7, label: "ANA ALMEIDA", secondary: "" }]; },
    async onSubmit() { submissions += 1; },
  });

  fixture.input("ana");
  await new Promise(resolve => setTimeout(resolve, 5));
  fixture.choose(0);
  fixture.search.value = "CLIENTE ALTERADO";
  await fixture.submit();

  assert.equal(submissions, 0);
  assert.match(fixture.errors.textContent, /seleção.*Cliente.*não corresponde|Cliente.*seleção/i);
  controller.cleanup();
});

test("resposta obsoleta não substitui nem comprova a seleção da busca atual", async () => {
  const fixture = relationshipFormFixture();
  const submissions = [];
  let releaseOld;
  let oldStarted;
  const oldStartedPromise = new Promise(resolve => { oldStarted = resolve; });
  const columns = mapSharePointColumns([{
    name: "CLIENTE",
    displayName: "Cliente",
    required: true,
    lookup: { listId: lookupListId, columnName: "Title" },
  }], {});
  const controller = dynamicForm.renderDynamicForm(fixture.root, {
    entity: {}, columns, relationshipDebounceMs: 0,
    async relationshipSearch(_column, term) {
      if (term === "an") {
        oldStarted();
        await new Promise(resolve => { releaseOld = resolve; });
        return [{ id: 999, label: "RESPOSTA OBSOLETA", secondary: "" }];
      }
      return [{ id: 7, label: "ANA ALMEIDA", secondary: "" }];
    },
    async onSubmit(fields) { submissions.push(fields); },
  });

  fixture.input("an");
  await oldStartedPromise;
  fixture.input("ana");
  await new Promise(resolve => setTimeout(resolve, 5));
  fixture.choose(0);
  releaseOld();
  await new Promise(resolve => setTimeout(resolve, 5));
  await fixture.submit();

  assert.deepEqual(submissions, [{ CLIENTELookupId: 7 }]);
  assert.equal(fixture.hidden.value, "7");
  assert.equal(fixture.search.value, "ANA ALMEIDA");
  controller.cleanup();
});
