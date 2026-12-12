import { bindReportLandscape } from "./report-landscape.js";
import { applyScreenNavigation } from "./screen-navigation.js";
import { bindPowerBiPinch } from "./powerbi-pinch.js";
export const POWERBI_REPORT_ID = "188c0311-65d4-40f8-9bb9-02090f44a0fb";
export const POWERBI_EMBED_URL = `https://app.powerbi.com/reportEmbed?reportId=${POWERBI_REPORT_ID}`;
export const POWERBI_REPORT_URL = `https://app.powerbi.com/groups/me/reports/${POWERBI_REPORT_ID}?experience=power-bi`;

const MIN_REPORT_ZOOM = 0.25;
const MAX_REPORT_ZOOM = 2;
const REPORT_ZOOM_STEP = 1.25;

async function createPowerBiClient() {
  const sdkModule = await import("powerbi-client");
  const sdk = sdkModule.service?.Service ? sdkModule : sdkModule.default;
  if (!sdk?.service?.Service || !sdk?.factories || !sdk?.models) {
    throw new Error("A biblioteca de incorporação do Power BI não foi carregada.");
  }
  const service = new sdk.service.Service(
    sdk.factories.hpmFactory,
    sdk.factories.wpmpFactory,
    sdk.factories.routerFactory,
  );
  return {
    models: sdk.models,
    embed: service.embed.bind(service),
    reset: service.reset.bind(service),
  };
}

export function createPowerBiDashboardView({
  documentRef = globalThis.document,
  host = documentRef?.body,
  powerBiClient: suppliedPowerBiClient = null,
} = {}) {
  if (!documentRef?.createElement || !host?.append) {
    throw new TypeError("A tela do Power BI requer um documento e um contêiner válidos.");
  }

  let dialog = null;
  let landscape = null;
  let returnFocus = null;
  let powerBiClient = suppliedPowerBiClient;
  let report = null;
  let reportContainer = null;
  let zoomControls = null;
  let stopPinch = null;
  let openRevision = 0;
  let onHomeAction = null;

  function close() {
    if (!dialog) return false;
    const current = dialog;
    dialog = null;
    openRevision += 1;
    stopPinch?.();
    stopPinch = null;
    zoomControls = null;
    report?.off?.("loaded", handleLoaded);
    report?.off?.("error", handleError);
    report = null;
    if (reportContainer) {
      try { powerBiClient?.reset?.(reportContainer); } catch { /* The DOM still closes if SDK cleanup fails. */ }
    }
    reportContainer = null;
    onHomeAction = null;
    current.removeEventListener("click", handleClick);
    documentRef.removeEventListener?.("keydown", handleKeydown);
    current.remove();
    landscape?.destroy();
    landscape = null;
    returnFocus?.focus?.();
    returnFocus = null;
    return true;
  }

  function handleClick(event) {
    if (event.target?.closest?.("[data-powerbi-home]")) {
      const navigateHome = onHomeAction;
      close();
      navigateHome?.();
      return;
    }
    if (event.target?.closest?.("[data-powerbi-close]")) {
      close();
      return;
    }
    const zoomButton = event.target?.closest?.("[data-powerbi-zoom]");
    if (zoomButton) void changeReportZoom(zoomButton.dataset.powerbiZoom);
  }

  async function changeReportZoom(action) {
    const controls = zoomControls;
    const currentReport = report;
    if (!currentReport || !controls || controls.hidden || controls.hasAttribute("aria-busy")) return;
    const status = controls.querySelector('[role="status"]');
    controls.setAttribute("aria-busy", "true");
    status.textContent = "";
    try {
      if (action === "fit") {
        const { LayoutType, DisplayOption } = powerBiClient.models;
        await currentReport.updateSettings({
          layoutType: LayoutType.Custom,
          customLayout: { displayOption: DisplayOption.FitToPage },
        });
        return;
      }
      const currentZoom = await currentReport.getZoom();
      if (report !== currentReport) return;
      if (!Number.isFinite(currentZoom) || currentZoom <= 0) throw new Error("Escala inválida do relatório.");
      const nextZoom = action === "in"
        ? Math.min(MAX_REPORT_ZOOM, Math.max(MIN_REPORT_ZOOM, currentZoom * REPORT_ZOOM_STEP))
        : Math.max(MIN_REPORT_ZOOM, currentZoom / REPORT_ZOOM_STEP);
      if (action === "in" ? nextZoom > currentZoom : nextZoom < currentZoom) {
        await currentReport.setZoom(nextZoom);
      }
    } catch {
      if (report === currentReport) status.textContent = "Não foi possível alterar o zoom do relatório. Tente novamente.";
    } finally {
      controls.removeAttribute("aria-busy");
    }
  }

  function handleKeydown(event) {
    if (event.key === "Escape") close();
  }

  function handleLoaded() {
    if (!dialog) return;
    const hint = dialog.querySelector(".powerbi-dashboard__hint");
    hint.textContent = "";
    hint.hidden = true;
    zoomControls.hidden = false;
    stopPinch ??= bindPowerBiPinch(reportContainer, zoomControls, changeReportZoom);
  }

  function handleError(event) {
    if (!dialog) return;
    const detail = event?.detail || event;
    const message = String(detail?.message || detail?.detailedMessage || "").trim();
    const hint = dialog.querySelector(".powerbi-dashboard__hint");
    hint.textContent = message
      ? `O Power BI não conseguiu carregar o relatório: ${message}`
      : "O Power BI não conseguiu carregar o relatório. Confira o acesso e a licença da conta Microsoft.";
    hint.hidden = false;
  }

  async function open({ accessToken, getAccessToken, onHome } = {}) {
    if (dialog) return true;
    if (!String(accessToken || "").trim()) throw new TypeError("É necessário autenticar no Power BI antes de abrir o relatório.");
    if (typeof getAccessToken !== "function") throw new TypeError("A renovação segura do token do Power BI não está disponível.");

    returnFocus = documentRef.activeElement;
    dialog = documentRef.createElement("section");
    dialog.className = "powerbi-dashboard";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", "Painel Power BI ENERGÉTICA");
    dialog.tabIndex = -1;

    const header = documentRef.createElement("header");
    header.className = "powerbi-dashboard__header";
    const closeButton = documentRef.createElement("button");
    closeButton.type = "button";
    closeButton.dataset.powerbiClose = "true";
    closeButton.className = "powerbi-dashboard__back";
    closeButton.setAttribute("aria-label", "Voltar para a conversa");
    closeButton.textContent = "‹";
    const homeButton = documentRef.createElement("button");
    homeButton.type = "button";
    homeButton.dataset.powerbiHome = "true";
    homeButton.className = "powerbi-dashboard__home";
    homeButton.setAttribute("aria-label", "Ir ao menu principal");
    homeButton.title = "Ir ao menu principal";
    homeButton.textContent = "🏠";
    const heading = documentRef.createElement("div");
    heading.className = "powerbi-dashboard__heading";
    const title = documentRef.createElement("h1");
    title.textContent = "📊 POWER BI";
    heading.append(title);
    const directLink = documentRef.createElement("a");
    directLink.className = "powerbi-dashboard__direct-link";
    directLink.href = POWERBI_REPORT_URL;
    directLink.target = "_blank";
    directLink.rel = "noopener noreferrer";
    directLink.textContent = "Abrir no Power BI";
    const hint = documentRef.createElement("p");
    hint.className = "powerbi-dashboard__hint";
    hint.setAttribute("role", "status");
    hint.hidden = true;

    zoomControls = documentRef.createElement("div");
    zoomControls.className = "powerbi-dashboard__zoom";
    zoomControls.setAttribute("role", "group");
    zoomControls.setAttribute("aria-label", "Zoom do relatório");
    zoomControls.hidden = true;
    for (const [action, label, text] of [
      ["out", "Diminuir zoom do relatório", "−"],
      ["fit", "Ajustar relatório à tela", "Ajustar"],
      ["in", "Aumentar zoom do relatório", "+"],
    ]) {
      const button = documentRef.createElement("button");
      button.type = "button";
      button.dataset.powerbiZoom = action;
      button.setAttribute("aria-label", label);
      button.title = label;
      button.textContent = text;
      zoomControls.append(button);
    }
    const zoomStatus = documentRef.createElement("span");
    zoomStatus.className = "powerbi-dashboard__zoom-status";
    zoomStatus.setAttribute("role", "status");
    zoomControls.append(zoomStatus);

    const frameWrap = documentRef.createElement("div");
    frameWrap.className = "powerbi-dashboard__frame-wrap";
    reportContainer = documentRef.createElement("div");
    reportContainer.className = "powerbi-dashboard__report";
    reportContainer.setAttribute("aria-label", "Relatório Power BI ENERGÉTICA com todas as abas");
    frameWrap.append(reportContainer);
    applyScreenNavigation({ header, back: closeButton, home: homeButton, title: heading });
    header.append(zoomControls, directLink);
    onHomeAction = typeof onHome === "function" ? onHome : null;
    dialog.append(header, hint, frameWrap);
    dialog.addEventListener("click", handleClick);
    documentRef.addEventListener?.("keydown", handleKeydown);
    host.append(dialog);
    landscape = bindReportLandscape(dialog);
    closeButton.focus?.();

    const currentDialog = dialog;
    const revision = ++openRevision;
    try {
      powerBiClient ||= await createPowerBiClient();
      if (dialog !== currentDialog || openRevision !== revision) return false;
      report = powerBiClient.embed(reportContainer, {
        type: "report",
        id: POWERBI_REPORT_ID,
        embedUrl: POWERBI_EMBED_URL,
        accessToken,
        tokenType: powerBiClient.models.TokenType.Aad,
        settings: {
          panes: {
            filters: { visible: true, expanded: false },
            pageNavigation: { visible: true, position: powerBiClient.models.PageNavigationPosition.Bottom },
          },
        },
        eventHooks: {
          accessTokenProvider: async () => {
            const token = String(await getAccessToken() || "").trim();
            if (!token) throw new Error("Não foi possível renovar o token do Power BI.");
            return token;
          },
        },
      });
      report?.on?.("loaded", handleLoaded);
      report?.on?.("error", handleError);
      return true;
    } catch (error) {
      if (dialog === currentDialog && openRevision === revision) {
        hint.textContent = "Não foi possível incorporar o relatório. Confira a permissão Power BI da conta e tente novamente.";
        hint.hidden = false;
      }
      throw error;
    }
  }

  return Object.freeze({
    open,
    close,
    destroy() { close(); },
  });
}
