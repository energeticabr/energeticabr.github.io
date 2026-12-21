import test from "node:test";
import assert from "node:assert/strict";

import { createBrowserAuth } from "../src/web/browser-auth.js";

const config = Object.freeze({
  tenantId: "tenant-id",
  clientId: "client-id",
  scopes: ["openid", "profile", "User.Read"],
  webRedirectUri: "https://www.energeticabr.com/energetico/",
});

test("pede login interativo Microsoft com um desafio diferente em cada tentativa", async () => {
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  const requests = [];
  const client = {
    async initialize() {},
    async handleRedirectPromise() { return { account }; },
    async acquireTokenPopup(request) {
      requests.push(request);
      return { account: requests.length === 1 ? account : { homeAccountId: "account-2" }, idToken: "proof" };
    },
  };
  const auth = createBrowserAuth({ client, config });
  await auth.initialize();
  assert.equal(await auth.reauthenticate("first"), "proof");
  await assert.rejects(auth.reauthenticate("second"), /mesma conta Microsoft/);
  assert.deepEqual(requests.map(({ nonce, prompt, loginHint }) => ({ nonce, prompt, loginHint })), [
    { nonce: "first", prompt: "login", loginHint: account.username },
    { nonce: "second", prompt: "login", loginHint: account.username },
  ]);
  assert.equal(auth.getAccount().homeAccountId, account.homeAccountId);
});

for(const resumeAction of ['action_hr_create_idfolha','open-tax-guides-report'])test(`${resumeAction} can resume after Microsoft consent`, async () => {
  const account = { homeAccountId: 'account-1', username: 'pessoa@energeticabr.com' };
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const client = { async initialize() {}, async handleRedirectPromise() { return null; },
    getAllAccounts: () => [account], async acquireTokenRedirect() {} };
  const first = createBrowserAuth({ client, config, storage });
  await first.initialize();
  await first.authorize(['Sites.ReadWrite.All'], { resumeAction });
  const resumed = createBrowserAuth({ config, storage, client: { ...client,
    async handleRedirectPromise() { return { account, scopes: ['Sites.ReadWrite.All'], accessToken: 'sheet-token' }; } } });
  await resumed.initialize();
  assert.equal(resumed.consumePendingAction(), resumeAction);
  assert.equal(resumed.consumePendingAction(), null);
  assert.equal(values.size, 0);
});

test("restaura a conta do retorno Microsoft e obtém token silenciosamente", async () => {
  const calls = [];
  const account = {
    homeAccountId: "account-1",
    localAccountId: "local-1",
    tenantId: "tenant-id",
    environment: "login.windows.net",
    username: "pessoa@energeticabr.com",
    name: "Pessoa",
  };
  const client = {
    async initialize() { calls.push(["initialize"]); },
    async handleRedirectPromise() { calls.push(["redirect"]); return { account }; },
    getAllAccounts() { throw new Error("não deve consultar o cache após retorno válido"); },
    async acquireTokenSilent(request) {
      calls.push(["token", request]);
      return { accessToken: "segredo" };
    },
  };

  const auth = createBrowserAuth({ client, config });

  assert.deepEqual(await auth.initialize(), {
    homeAccountId: "account-1",
    username: "pessoa@energeticabr.com",
    name: "Pessoa",
  });
  assert.equal(await auth.getToken(["User.Read"]), "segredo");
  assert.deepEqual(calls, [
    ["initialize"],
    ["redirect"],
    ["token", { account, scopes: ["User.Read"] }],
  ]);
  assert.doesNotMatch(JSON.stringify(auth), /segredo/);
});

test("solicita ao MSAL um token novo após rejeição do bearer pelo Graph", async () => {
  const calls = [];
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  const client = {
    async initialize() {},
    async handleRedirectPromise() { return { account }; },
    async acquireTokenSilent(request) {
      calls.push(request);
      return { accessToken: "token-novo" };
    },
  };
  const auth = createBrowserAuth({ client, config });
  await auth.initialize();

  assert.equal(await auth.getToken(["Sites.Read.All"], { forceRefresh: true }), "token-novo");
  assert.deepEqual(calls, [{ account, scopes: ["Sites.Read.All"], forceRefresh: true }]);
});

test("saída entrega ao MSAL a conta completa preservada internamente", async () => {
  const account = {
    homeAccountId: "account-1",
    localAccountId: "local-1",
    tenantId: "tenant-id",
    environment: "login.windows.net",
    username: "pessoa@energeticabr.com",
    name: "Pessoa",
  };
  const calls = [];
  const client = {
    async initialize() {},
    async handleRedirectPromise() { return { account }; },
    getAllAccounts() { return []; },
    async logoutRedirect(request) { calls.push(request); },
  };
  const auth = createBrowserAuth({ client, config });
  await auth.initialize();

  await auth.signOut();

  assert.deepEqual(calls, [{
    account,
    postLogoutRedirectUri: "https://www.energeticabr.com/energetico/",
  }]);
  assert.equal(auth.getAccount(), null);
});

test("inicia login por redirecionamento na URL exclusiva da PWA", async () => {
  const calls = [];
  const client = {
    async initialize() {},
    async handleRedirectPromise() { return null; },
    getAllAccounts() { return []; },
    async loginRedirect(request) { calls.push(request); },
  };
  const auth = createBrowserAuth({ client, config });
  await auth.initialize();

  await auth.signIn();

  assert.deepEqual(calls, [{
    scopes: ["openid", "profile", "User.Read"],
    redirectUri: "https://www.energeticabr.com/energetico/",
  }]);
});

test("aguarda a saída do MSAL antes de abrir um novo login no navegador", async () => {
  const logout = Promise.withResolvers();
  const calls = [];
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  const auth = createBrowserAuth({ config, client: {
    async initialize() {},
    async handleRedirectPromise() { return { account }; },
    logoutRedirect() { calls.push("logout"); return logout.promise; },
    async loginRedirect() { calls.push("login"); return { account }; },
  } });
  await auth.initialize();

  const leaving = auth.signOut();
  const entering = auth.signIn();
  const beforeLogoutFinished = [...calls];
  logout.resolve();
  await leaving;

  assert.deepEqual(beforeLogoutFinished, ["logout"]);
  assert.equal((await entering).homeAccountId, account.homeAccountId);
  assert.deepEqual(calls, ["logout", "login"]);
});

test("falha fechada quando token silencioso exige interação", async () => {
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  const client = {
    async initialize() {},
    async handleRedirectPromise() { return null; },
    getAllAccounts() { return [account]; },
    async acquireTokenSilent() { throw { errorCode: "interaction_required", message: "segredo interno" }; },
  };
  const auth = createBrowserAuth({ client, config });
  await auth.initialize();

  await assert.rejects(auth.getToken(["User.Read"]), error => {
    assert.equal(error.code, "AUTH_REQUIRED");
    assert.equal(error.message, "Entre novamente com a Microsoft.");
    assert.doesNotMatch(error.message, /segredo/);
    return true;
  });
});

test("trata consent_required como necessidade de autorização interativa do SharePoint", async () => {
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  const client = {
    async initialize() {},
    async handleRedirectPromise() { return null; },
    getAllAccounts() { return [account]; },
    async acquireTokenSilent() { throw { errorCode: "consent_required" }; },
  };
  const auth = createBrowserAuth({ client, config });
  await auth.initialize();

  await assert.rejects(auth.getToken(["https://energeticaltda-my.sharepoint.com/AllSites.Read"]), error => {
    assert.equal(error.code, "AUTH_REQUIRED");
    return true;
  });
});

test("autoriza interativamente o escopo solicitado e mantém a conta selecionada", async () => {
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  const calls = [];
  const client = {
    async initialize() {},
    async handleRedirectPromise() { return null; },
    getAllAccounts() { return [account]; },
    async acquireTokenRedirect(request) { calls.push(request); },
  };
  const auth = createBrowserAuth({ client, config });
  await auth.initialize();

  await auth.authorize(["https://energeticaltda-my.sharepoint.com/AllSites.Read"]);

  assert.deepEqual(calls, [{ account, scopes: ["https://energeticaltda-my.sharepoint.com/AllSites.Read"], redirectUri: config.webRedirectUri }]);
  assert.equal(auth.getAccount().username, "pessoa@energeticabr.com");
});

test("autoriza a prévia de anexos em uma janela separada sem gravar retomada por redirecionamento", async () => {
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  const scopes = ["https://energeticaltda-my.sharepoint.com/AllSites.Read"];
  const client = {
    async initialize() {},
    async handleRedirectPromise() { return null; },
    getAllAccounts: () => [account],
    async acquireTokenRedirect() { assert.fail("a autorização deve preservar a página atual"); },
    async acquireTokenPopup(request) {
      assert.deepEqual(request, { account, scopes, redirectUri: config.webRedirectUri });
      return { account, scopes, accessToken: "read-token" };
    },
  };
  const auth = createBrowserAuth({ client, config, storage: {
    getItem: () => null, removeItem() {}, setItem() { assert.fail("a janela separada não grava retomada"); },
  } });
  await auth.initialize();
  await auth.authorize(scopes, { interaction: "popup", resumeAction: "home-document-control-report" });
  assert.equal(auth.getAccount().homeAccountId, account.homeAccountId);
});

test("retoma a abertura da Galeria Pedidos após consentimento Microsoft por redirecionamento", async () => {
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  const values = new Map();
  const storage = {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); },
  };
  const firstClient = {
    async initialize() {},
    async handleRedirectPromise() { return null; },
    getAllAccounts() { return [account]; },
    async acquireTokenRedirect() {},
  };
  const scopes = ["Sites.Read.All"];
  const firstAuth = createBrowserAuth({ client: firstClient, config, storage });
  await firstAuth.initialize();
  await firstAuth.authorize(scopes, { resumeAction: "action_orders_gallery" });

  const resumedClient = {
    async initialize() {},
    async handleRedirectPromise() { return { account, accessToken: "gallery-token", scopes }; },
    getAllAccounts() { return [account]; },
  };
  const resumedAuth = createBrowserAuth({ client: resumedClient, config, storage });
  await resumedAuth.initialize();

  assert.equal(resumedAuth.consumePendingAction(), "action_orders_gallery");
  assert.equal(resumedAuth.consumePendingAction(), null, "a ação de retorno só pode ser consumida uma vez");
  assert.equal(values.size, 0, "o marcador de sessão deve ser removido após o retorno válido");
});

test("retoma a abertura da Galeria de Despesas Recorrentes após consentimento Microsoft", async () => {
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  const values = new Map();
  const storage = {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); },
  };
  const firstAuth = createBrowserAuth({
    storage,
    config,
    client: {
      async initialize() {},
      async handleRedirectPromise() { return null; },
      getAllAccounts() { return [account]; },
      async acquireTokenRedirect() {},
    },
  });
  await firstAuth.initialize();
  await firstAuth.authorize(["Sites.Read.All"], { resumeAction: "action_recurring_expenses_gallery" });

  const resumedAuth = createBrowserAuth({
    storage,
    config,
    client: {
      async initialize() {},
      async handleRedirectPromise() {
        return { account, accessToken: "gallery-token", scopes: ["Sites.Read.All"] };
      },
      getAllAccounts() { return [account]; },
    },
  });
  await resumedAuth.initialize();

  assert.equal(resumedAuth.consumePendingAction(), "action_recurring_expenses_gallery");
  assert.equal(resumedAuth.consumePendingAction(), null);
  assert.equal(values.size, 0);
});

test("retoma galerias, cargos e GANTT após consentimento Microsoft", async () => {
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  for (const action of ["action_hr_gallery_idfolha", "action_hr_gallery_folhapgto", "action_hr_gallery_holerite", "open-holerite-report", "open-stage-gantt", "action_hr_gallery_funcionarios", "action_cargos_table",
    "action_supplier_gallery", "action_account_gallery", "action_material_type_gallery", "action_unit_of_measure_gallery", "action_branch_gallery", "action_hr_tax_guides_gallery",
    "action_hr_accounting_payslips"]) {
    const scopes = [action.startsWith("action_hr_") || ["action_cargos_table", "open-stage-gantt"].includes(action) ? "Sites.Read.All" : "Sites.ReadWrite.All"];
    const values = new Map();
    const storage = {
      getItem(key) { return values.get(key) ?? null; },
      setItem(key, value) { values.set(key, value); },
      removeItem(key) { values.delete(key); },
    };
    const firstAuth = createBrowserAuth({
      storage, config,
      client: {
        async initialize() {},
        async handleRedirectPromise() { return null; },
        getAllAccounts() { return [account]; },
        async acquireTokenRedirect() {},
      },
    });
    await firstAuth.initialize();
    await firstAuth.authorize(scopes, { resumeAction: action });

    const resumedAuth = createBrowserAuth({
      storage, config,
      client: {
        async initialize() {},
        async handleRedirectPromise() {
          return { account, accessToken: "gallery-token", scopes };
        },
        getAllAccounts() { return [account]; },
      },
    });
    await resumedAuth.initialize();
    assert.equal(resumedAuth.consumePendingAction(), action);
    assert.equal(values.size, 0);
  }
});

test("retoma o painel Power BI depois do consentimento delegado", async () => {
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  const values = new Map();
  const storage = {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); },
  };
  const scopes = ["https://analysis.windows.net/powerbi/api/Report.Read.All"];
  const firstAuth = createBrowserAuth({
    storage,
    config,
    client: {
      async initialize() {},
      async handleRedirectPromise() { return null; },
      getAllAccounts() { return [account]; },
      async acquireTokenRedirect() {},
    },
  });
  await firstAuth.initialize();
  await firstAuth.authorize(scopes, { resumeAction: "action_powerbi_dashboard" });

  const resumedAuth = createBrowserAuth({
    storage,
    config,
    client: {
      async initialize() {},
      async handleRedirectPromise() { return { account, accessToken: "powerbi-token", scopes }; },
      getAllAccounts() { return [account]; },
    },
  });
  await resumedAuth.initialize();

  assert.equal(resumedAuth.consumePendingAction(), "action_powerbi_dashboard");
  assert.equal(values.size, 0);
});

test("usa mensagem genérica se não puder preservar a ação durante a autorização Microsoft", async () => {
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  const calls = [];
  const auth = createBrowserAuth({
    storage: {
      getItem() { return null; },
      setItem() { throw new Error("storage indisponível"); },
      removeItem() {},
    },
    config,
    client: {
      async initialize() {},
      async handleRedirectPromise() { return null; },
      getAllAccounts() { return [account]; },
      async acquireTokenRedirect(request) { calls.push(request); },
    },
  });
  await auth.initialize();

  await assert.rejects(
    auth.authorize(["Sites.Read.All"], { resumeAction: "action_recurring_expenses_gallery" }),
    error => {
      assert.equal(error.code, "AUTH_FAILED");
      assert.equal(error.message, "Não foi possível preservar a ação solicitada durante a autorização Microsoft.");
      return true;
    },
  );
  assert.deepEqual(calls, []);
});

test("não retoma pedidos usando conta em cache quando o retorno não identifica a conta", async () => {
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  const values = new Map();
  const storage = {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); },
  };
  const firstAuth = createBrowserAuth({
    storage,
    config,
    client: {
      async initialize() {},
      async handleRedirectPromise() { return null; },
      getAllAccounts() { return [account]; },
      async acquireTokenRedirect() {},
    },
  });
  await firstAuth.initialize();
  await firstAuth.authorize(["Sites.Read.All"], { resumeAction: "action_orders_gallery" });

  const resumedAuth = createBrowserAuth({
    storage,
    config,
    client: {
      async initialize() {},
      async handleRedirectPromise() { return { accessToken: "token", scopes: ["Sites.Read.All"] }; },
      getAllAccounts() { return [account]; },
    },
  });
  await resumedAuth.initialize();

  assert.equal(resumedAuth.consumePendingAction(), null);
});

test("consentimento Microsoft retoma cada nova galeria local", async () => {
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  for (const action of ["provision-report", "action_asset_gallery", "action_asset_function_gallery", "action_asset_product_gallery", "action_asset_group_gallery", "action_work_diary_gallery", "action_quote_gallery", "action_contract_gallery", "action_contract_line_gallery", "action_measurement_gallery", "action_measurement_line_gallery", "action_stage_demonstrative_gallery", "action_construction_stage_gallery"]) {
    const values = new Map();
    const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
    const first = createBrowserAuth({ storage, config, client: {
      async initialize() {}, async handleRedirectPromise() { return null; },
      getAllAccounts() { return [account]; }, async acquireTokenRedirect() {},
    } });
    await first.initialize();
    await first.authorize(["Sites.Read.All"], { resumeAction: action });
    const resumed = createBrowserAuth({ storage, config, client: {
      async initialize() {},
      async handleRedirectPromise() { return { account, accessToken: "gallery-token", scopes: ["Sites.Read.All"] }; },
      getAllAccounts() { return [account]; },
    } });
    await resumed.initialize();
    assert.equal(resumed.consumePendingAction(), action);
    assert.equal(resumed.consumePendingAction(), null);
    assert.equal(values.size, 0);
  }
});

test("retoma validação de pedidos apenas com conta e escopos confirmados pelo retorno Microsoft", async () => {
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  for (const [redirect, expected] of [
    [{ account, accessToken: "report-token", scopes: ["Sites.Read.All"] }, "order-validation-report"],
    [{ account: { ...account, homeAccountId: "other-account" }, accessToken: "report-token", scopes: ["Sites.Read.All"] }, null],
    [{ account, accessToken: "report-token", scopes: ["User.Read"] }, null],
    [{ account, scopes: ["Sites.Read.All"] }, null],
    [null, null],
  ]) {
    const values = new Map();
    const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
    const first = createBrowserAuth({ storage, config, client: {
      async initialize() {}, async handleRedirectPromise() { return null; },
      getAllAccounts() { return [account]; }, async acquireTokenRedirect() {},
    } });
    await first.initialize();
    await first.authorize(["Sites.Read.All"], { resumeAction: "order-validation-report" });
    assert.equal(values.size, 1, "a ação precisa ser preservada antes do redirecionamento");
    const resumed = createBrowserAuth({ storage, config, client: {
      async initialize() {}, async handleRedirectPromise() { return redirect; },
      getAllAccounts() { return [account]; },
    } });
    await resumed.initialize();
    assert.equal(resumed.consumePendingAction(), expected);
    assert.equal(resumed.consumePendingAction(), null);
    assert.equal(values.size, 0);
  }
});

for (const [action, scopes] of [
  ['action_dda_gallery', ['Sites.Read.All']],
  ['action_notas_fiscais_sefaz_gallery', ['https://energeticaltda.sharepoint.com/AllSites.Read']],
  ['action_nfe_report', ['https://energeticaltda.sharepoint.com/AllSites.Write']],
]) test(`retoma ${action} após consentimento Microsoft`, async () => {
  const account = { homeAccountId: "account-1", username: "pessoa@energeticabr.com" };
  const values = new Map();
  const storage = {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); },
  };
  const firstAuth = createBrowserAuth({
    storage,
    config,
    client: {
      async initialize() {},
      async handleRedirectPromise() { return null; },
      getAllAccounts() { return [account]; },
      async acquireTokenRedirect() {},
    },
  });
  await firstAuth.initialize();
  await firstAuth.authorize(scopes, { resumeAction: action });

  const resumedAuth = createBrowserAuth({
    storage,
    config,
    client: {
      async initialize() {},
      async handleRedirectPromise() {
        return { account, accessToken: "gallery-token", scopes };
      },
      getAllAccounts() { return [account]; },
    },
  });
  await resumedAuth.initialize();

  assert.equal(resumedAuth.consumePendingAction(), action);
  assert.equal(resumedAuth.consumePendingAction(), null);
  assert.equal(values.size, 0);
});
