import { PublicClientApplication } from "@azure/msal-browser";
import { broadcastResponseToMainFrame } from "@azure/msal-browser/redirect-bridge";

import { APP_CONFIG } from "../config.js";
import { createAppController } from "../app-controller.js";
import { createPendingConstructionDiaryData } from "../chat/pending-construction-diary-data.js";
import { createChatClient } from "../chat/chat-client.js";
import { createCodexErrorDiagnostics, redactDiagnostic } from '../chat/codex-error-diagnostics.js';
import { installCodexErrorReporting } from '../ui/codex-error-report.js';
import { createConversationStore } from "../chat/conversation-store.js";
import { createChatView } from "../ui/chat-view.js";
import { createBrowserAuth } from "./browser-auth.js";
import { createBrowserPorts } from "./browser-ports.js";
import { createAttachmentPreview } from "./attachment-preview.js";
import { installAppZoomGuard } from "./app-zoom-guard.js";
import { bindAttachmentSync } from "./attachment-sync.js";
import { bindPageLifecycle } from "./page-lifecycle.js";
import { createRecoveryStorage } from "./recovery-storage.js";
import { createInstallView } from "./install-view.js";
import { bridgeMicrosoftAuthResponse } from "./redirect-bridge.js";
import { createShortcutClient } from "./shortcut-client.js";
import "../styles.css";
import "../ui/supplier-payroll.css";
import "../ui/meal-voucher.css";
import '../ui/payroll-breakdown.css';
import '../ui/payroll-provision.css';
import "../ui/launch-gallery.css";
import "../ui/searchable-filter-selects.css";
import "../ui/gallery-record-actions.css";
import "../ui/hr-payroll-gallery.css";
import "../ui/swile.css";
import "../ui/orders-gallery.css";
import "../ui/orders-linked-report.css";
import "../ui/tasks-gallery.css";
import "../ui/payment-ledger.css";
import "../ui/provision-report.css";
import "../ui/dda-report.css";
import "../ui/nfe-report.css";
import "../ui/order-validation-report.css";
import "../ui/management-report.css";
import "../ui/cargos.css";
import "../ui/attendance-summary.css";
import "../ui/stage-progress.css";
import "../ui/stage-gantt.css";
import "../ui/supplier-payroll-report.css";
import "../ui/trancid-report.css";
import "../ui/commercial-receipts.css";
import "../ui/commercial-milestones.css";
import "../ui/commercial-documents.css";
import "../ui/sac-pathologies.css";
import "../ui/depreciation-report.css";
import "../ui/document-control-report.css";
import "../ui/task-association-report.css";
import "../ui/contractor-control-report.css";
import "../ui/general-summary-report.css";
import "../ui/registration-gallery.css";
import '../ui/tax-guides-report.css';
import "../ui/contractor-employment-view.css";
import "./attachment-preview.css";

const root = globalThis.document?.querySelector("#app");
const toolsRoot = globalThis.document?.querySelector("#app-tools");

async function start() {
  if (!root) return;
  installAppZoomGuard();
  const msalClient = new PublicClientApplication({
    auth: {
      clientId: APP_CONFIG.clientId,
      authority: `https://login.microsoftonline.com/${APP_CONFIG.tenantId}`,
      redirectUri: APP_CONFIG.webRedirectUri,
      postLogoutRedirectUri: APP_CONFIG.webRedirectUri,
      navigateToLoginRequestUrl: false,
    },
    cache: { cacheLocation: "sessionStorage", storeAuthStateInCookie: false },
  });
  const auth = createBrowserAuth({ client: msalClient, config: APP_CONFIG });
  const installView = toolsRoot ? createInstallView(toolsRoot, {
    client: createShortcutClient({
      apiBaseUrl: APP_CONFIG.apiBaseUrl,
      tokenProvider: scopes => auth.getToken(scopes),
    }),
  }) : null;
  const ports = createBrowserPorts();
  const preview = createAttachmentPreview({ exportMedia: ports.exportMedia });
  const diagnostics = createCodexErrorDiagnostics();
  const client = createChatClient({
    apiBaseUrl: APP_CONFIG.apiBaseUrl,
    tokenProvider: (scopes, options) => auth.getToken(scopes, options),
    onDiagnostic: diagnostics.record,
  });
  const view = createChatView(root, {
    onOpenSettings: installView ? () => installView.open() : undefined,
    ensureMicrophonePermission: ports.requestMicrophonePermission,
    transcribeAudio: file => client.transcribeAudio(file),
  });
  view.on("sign-out", () => installView?.setReady(false));
  const store = createConversationStore({ historyMode: "current-step" });
  const errorReporting = installCodexErrorReporting({ document: globalThis.document, diagnostics,
    request: (payload, options) => client.codexRequest('report_error', payload, options),
    getAccount: () => auth.getAccount(), getContext: () => store.getState(), platform: 'web' });
  const controller = createAppController({
    enableDdaReminders: true,
    enableDdaMenuAlert: true,
    enableSicoobMenuAlert: true,
    enableTaxGuidesMenuAlert: true, enableContractorMenuAlert: true,
    auth,
    recovery: createRecoveryStorage(),
    store,
    onDiagnosticError: diagnostics.recordError,
    view,
    native: { ...ports, previewMedia: preview.open, previewMediaCollection: preview.openCollection, closePreview: preview.close },
    client,
    pendingConstructionDiaryDataFactory: createPendingConstructionDiaryData,
  });
  // Bind before the first network await: iOS may hide/kill the page while resuming.
  let stopAttachmentSync = () => {};
  bindPageLifecycle({
    onSave: () => {
      controller.flushRecovery();
      controller.handleBackground();
    },
    onForeground: () => controller.handleForeground(),
    onRestore: () => controller.refreshAttachments({ silent: true }),
    onClose: () => {
      controller.stop();
      errorReporting.destroy();
      stopAttachmentSync();
      preview.destroy();
      installView?.destroy();
    },
  });
  await controller.start();
  stopAttachmentSync = bindAttachmentSync({ refresh: controller.refreshAttachments });
  installView?.setReady(Boolean(auth.getAccount()));
}

async function bootstrap() {
  const bridged = await bridgeMicrosoftAuthResponse({
    broadcastResponse: () => broadcastResponseToMainFrame(),
  });
  if (!bridged) await start();
}

bootstrap().catch(error => {
  if (!root) return;
  root.innerHTML = '<section class="auth-screen"><p class="error-banner" role="alert" data-codex-error>O Energético não conseguiu iniciar. Atualize a página e tente novamente.</p></section>';
  root.querySelector('[role="alert"]').dataset.codexStack = redactDiagnostic(error?.stack, 1800);
  installCodexErrorReporting({ document: globalThis.document, platform: 'web' });
});

if (globalThis.navigator?.serviceWorker) {
  globalThis.addEventListener?.("load", () => {
    globalThis.navigator.serviceWorker.register("/energetico/service-worker.js?v=5", { scope: "/energetico/" });
  });
}
