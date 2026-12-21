export class BrowserAuthError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "BrowserAuthError";
    this.code = code;
  }
}

function normalizedAccount(account) {
  if (!account) return null;
  return Object.freeze({
    homeAccountId: String(account.homeAccountId || ""),
    username: String(account.username || ""),
    name: String(account.name || account.username || "Usuário"),
  });
}

function normalizeError(error) {
  const code = String(error?.errorCode || error?.code || "").toLowerCase();
  if (code.includes("interaction") || code.includes("consent_required")
    || code.includes("account_selection_required") || code.includes("login_required") || code.includes("no_account")) {
    return new BrowserAuthError("AUTH_REQUIRED", "Entre novamente com a Microsoft.");
  }
  if (code.includes("cancel") || code.includes("user_cancel")) {
    return new BrowserAuthError("AUTH_CANCELLED", "Login cancelado.");
  }
  return new BrowserAuthError("AUTH_FAILED", "A autenticação Microsoft não foi concluída.");
}

export function createBrowserAuth({ client, config, storage }) {
  if (!client || !config?.webRedirectUri) {
    throw new TypeError("A autenticação Web requer cliente Microsoft e URL de retorno.");
  }
  let account = null;
  let msalAccount = null;
  let pendingSignOut = null;
  let pendingAction = null;
  let pendingStageFinish = null;
  let pendingTaskFinish = null;
  let pendingRegistrationMenuReturn = false;

  async function initialize() {
    pendingStageFinish = null;
    pendingTaskFinish = null;
    pendingRegistrationMenuReturn = false;
    try {
      await client.initialize();
      const redirect = await client.handleRedirectPromise();
      msalAccount = redirect?.account || client.getAllAccounts()?.[0] || null;
      account = normalizedAccount(msalAccount);
      pendingAction = null;
      const targetStorage = browserStorage(storage);
      let pending = null;
      try {
        const serialized = targetStorage?.getItem(PENDING_ACTION_KEY);
        if (serialized) pending = JSON.parse(serialized);
        targetStorage?.removeItem(PENDING_ACTION_KEY);
      } catch {
        removePendingAction(storage);
      }
      if (redirect?.account && redirect?.accessToken && account
        && redirect.account.homeAccountId === account.homeAccountId
        && pending?.version === 1
        && RESUMABLE_ACTIONS.has(pending.action)
        && (!['home-task-association-report', 'home-contractor-control-report', 'header-general-summary-report'].includes(pending.action)
          || (Array.isArray(pending.scopes) && pending.scopes.some(scope => String(scope).trim().toLowerCase() === 'sites.read.all')))
        && pending.accountId === account.homeAccountId
        && Array.isArray(pending.scopes)
        && grantedRequestedScopes(redirect, pending.scopes)) {
        pendingAction = pending.action;
        pendingStageFinish = stageFinishForAction(pending.action, pending.scopes, pending.stageFinishDraft);
        pendingTaskFinish = taskFinishForAction(pending.action, pending.scopes, pending.taskFinishDraft);
        pendingRegistrationMenuReturn = pending.returnToRegistrationMenu === true && SUPPLY_CATALOG_ACTIONS.includes(pending.action);
      }
      return account;
    } catch (error) {
      removePendingAction(storage);
      throw normalizeError(error);
    }
  }

  async function signIn() {
    if (pendingSignOut) await pendingSignOut;
    if (account) return account;
    try {
      const result = await client.loginRedirect({
        scopes: [...config.scopes],
        redirectUri: config.webRedirectUri,
      });
      msalAccount = result?.account || null;
      account = normalizedAccount(msalAccount);
      return account;
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async function getToken(scopes = ["User.Read"], options = {}) {
    if (!account || !msalAccount) throw new BrowserAuthError("AUTH_REQUIRED", "Entre novamente com a Microsoft.");
    try {
      const request = { account: msalAccount, scopes: [...scopes] };
      if (options?.forceRefresh === true) request.forceRefresh = true;
      const result = await client.acquireTokenSilent(request);
      if (!result?.accessToken) throw { errorCode: "interaction_required" };
      return result.accessToken;
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async function authorize(scopes = ["User.Read"], { resumeAction, stageFinishDraft, taskFinishDraft, returnToRegistrationMenu, interaction } = {}) {
    if (!account || !msalAccount) throw new BrowserAuthError("AUTH_REQUIRED", "Entre novamente com a Microsoft.");
    const requestedScopes = [...scopes];
    if (interaction === "popup") {
      const activeAccount = msalAccount;
      let result;
      try {
        result = await client.acquireTokenPopup({ account: activeAccount, scopes: requestedScopes, redirectUri: config.webRedirectUri });
      } catch (error) {
        throw normalizeError(error);
      }
      if (msalAccount !== activeAccount || result?.account?.homeAccountId !== activeAccount.homeAccountId
        || !result.accessToken || !grantedRequestedScopes(result, requestedScopes)) {
        throw new BrowserAuthError("AUTH_FAILED", "Não foi possível autorizar o acesso da conta Microsoft atual.");
      }
      return;
    }
    if (RESUMABLE_ACTIONS.has(resumeAction)) {
      try {
        const targetStorage = browserStorage(storage);
        if (!targetStorage) throw new Error("sessionStorage unavailable");
        const draft = stageFinishForAction(resumeAction, requestedScopes, stageFinishDraft);
        const taskDraft = taskFinishForAction(resumeAction, requestedScopes, taskFinishDraft);
        targetStorage.setItem(PENDING_ACTION_KEY, JSON.stringify({
          version: 1,
          action: resumeAction,
          accountId: account.homeAccountId,
          scopes: requestedScopes,
          ...(draft ? { stageFinishDraft: draft } : {}),
          ...(taskDraft ? { taskFinishDraft: taskDraft } : {}),
          ...(returnToRegistrationMenu === true && SUPPLY_CATALOG_ACTIONS.includes(resumeAction) ? { returnToRegistrationMenu: true } : {}),
        }));
      } catch {
        throw new BrowserAuthError("AUTH_FAILED", "Não foi possível preservar a ação solicitada durante a autorização Microsoft.");
      }
    }
    try {
      await client.acquireTokenRedirect({
        account: msalAccount,
        scopes: requestedScopes,
        redirectUri: config.webRedirectUri,
      });
    } catch (error) {
      removePendingAction(storage);
      throw normalizeError(error);
    }
  }

  async function signOut() {
    if (pendingSignOut) return pendingSignOut;
    const signedInAccount = msalAccount;
    account = null;
    msalAccount = null;
    pendingAction = null;
    pendingStageFinish = null;
    pendingTaskFinish = null;
    pendingRegistrationMenuReturn = false;
    removePendingAction(storage);
    const operation = client.logoutRedirect({
      account: signedInAccount,
      postLogoutRedirectUri: config.webRedirectUri,
    });
    pendingSignOut = Promise.resolve(operation).finally(() => { pendingSignOut = null; });
    return pendingSignOut;
  }

  async function reauthenticate(nonce) {
    if (!account || !msalAccount) throw new BrowserAuthError("AUTH_REQUIRED", "Entre novamente com a Microsoft.");
    const popupMessage = "Clique em Autenticar na Microsoft para abrir a janela de login.";
    if (globalThis.navigator?.userActivation?.isActive === false) {
      throw new BrowserAuthError("AUTH_POPUP_BLOCKED", popupMessage);
    }
    const activeAccount = msalAccount;
    let result;
    try {
      result = await client.acquireTokenPopup({
        scopes: ["User.Read"],
        redirectUri: config.webRedirectUri,
        prompt: "login",
        loginHint: activeAccount.username,
        nonce,
        extraQueryParameters: { max_age: "0" },
      });
    } catch (error) {
      if (String(error?.errorCode || "").includes("popup_window")) {
        throw new BrowserAuthError("AUTH_POPUP_BLOCKED", popupMessage);
      }
      throw normalizeError(error);
    }
    if (msalAccount !== activeAccount || result?.account?.homeAccountId !== activeAccount.homeAccountId || !result.idToken) {
      throw new BrowserAuthError("AUTH_FAILED", "Autentique-se com a mesma conta Microsoft usada no aplicativo.");
    }
    return result.idToken;
  }

  return Object.freeze({ initialize, signIn, getToken, authorize, reauthenticate, signOut, getAccount: () => account,
    consumePendingAction() { const action = pendingAction; pendingAction = null; return action; },
    consumePendingStageFinish() { const draft = pendingStageFinish; pendingStageFinish = null; return draft; },
    consumePendingTaskFinish() { const draft = pendingTaskFinish; pendingTaskFinish = null; return draft; },
    consumePendingRegistrationMenuReturn() {
      const returnToMenu = pendingRegistrationMenuReturn;
      pendingRegistrationMenuReturn = false;
      return returnToMenu;
    },
  });
}

const PENDING_ACTION_KEY = "energetico:msal-pending-action:v1";
const SUPPLY_CATALOG_ACTIONS = ["action_supplier_gallery", "action_account_gallery", "action_material_type_gallery", "action_unit_of_measure_gallery", "action_branch_gallery"];
const RESUMABLE_ACTIONS = new Set([
  'action_hr_tax_guides_gallery',
  'action_investment_gallery',
  'action_financial_movement_gallery',
  'action_institution_gallery',
  'action_investment_type_gallery',
  'action_profitability_gallery',
  'action_taxation_gallery',
  "action_attendance_summary",
  "open-rhid-mascot-report",
  'open-tax-guides-report',
  "action_stage_progress",
  "action_supplier_payroll_report",
  "action_commercial_receipts",
  "action_commercial_milestones",
  "action_commercial_documents",
  "action_sac_pathologies",
  "home-depreciation-report",
  "home-document-control-report",
  "home-task-association-report",
  "home-contractor-control-report",
  "header-general-summary-report",
  "action_cargos_table",
  "provision-report",
  "order-validation-report",
  "action_supplier_payroll_launch",
  "action_payroll_provision_create",
  "action_orders_gallery",
  "action_recurring_expenses_gallery",
  "action_dda_gallery",
  "action_notas_fiscais_sefaz_gallery",
  "action_nfe_report",
  "action_sicoob_transaction_report",
  "action_powerbi_dashboard",
  "action_hr_gallery_idfolha",
  "action_hr_gallery_holerite",
  "action_hr_weekly_payslips",
  "action_hr_accounting_payslips",
  "open-holerite-report",
  "open-stage-gantt",
  "action_hr_create_idfolha",
  "action_hr_gallery_folhapgto",
  "action_hr_gallery_funcionarios",
  ...SUPPLY_CATALOG_ACTIONS,
  "action_asset_gallery",
  "action_asset_function_gallery",
  "action_asset_product_gallery",
  "action_asset_group_gallery",
  "action_work_diary_gallery",
  "action_quote_gallery",
  "action_contract_gallery",
  "action_contract_line_gallery",
  "action_measurement_gallery",
  "action_measurement_line_gallery",
  "action_stage_demonstrative_gallery",
  "action_construction_stage_gallery",
]);

function stageFinishForAction(action, scopes, value) {
  if (!["action_stage_progress", "open-stage-gantt"].includes(action) || !scopes.some(scope => /^Sites\.Read(?:Write)?\.All$/i.test(scope))
    || typeof value?.id !== "string" || !/^[1-9]\d*$/.test(value.id) || !Number.isSafeInteger(Number(value.id))
    || typeof value.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.date)) return null;
  if (value.operation && (value.operation !== "start" || action !== "open-stage-gantt")) return null;
  return { id: value.id, date: value.date, ...(value.kind === "stage" ? { kind: "stage" } : {}),
    ...(value.operation === "start" ? { operation: "start" } : {}),
  };
}

function taskFinishForAction(action, scopes, value) {
  if (action !== "home-task-association-report" || !scopes.some(scope => /^Sites\.ReadWrite\.All$/i.test(scope))
    || !Number.isSafeInteger(value?.id) || value.id < 1
    || typeof value.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.date)) return null;
  return { id: value.id, date: value.date };
}

function browserStorage(storage) {
  try { return storage || globalThis.sessionStorage || null; }
  catch { return null; }
}

function removePendingAction(storage) {
  try { browserStorage(storage)?.removeItem(PENDING_ACTION_KEY); }
  catch { /* Storage may be unavailable in restricted browser contexts. */ }
}

function grantedRequestedScopes(result, requestedScopes) {
  const granted = new Set((Array.isArray(result?.scopes) ? result.scopes : []).map(scope => String(scope).trim().toLowerCase()));
  return requestedScopes.every(scope => granted.has(String(scope).trim().toLowerCase()));
}
