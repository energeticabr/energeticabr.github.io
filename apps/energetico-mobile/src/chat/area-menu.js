function isRootAreaQuestion(question) {
  return /QUAL\s+(?:ÁREA|AREA)[\s\S]*DESEJA\s+ACESSAR/i.test(question)
    || /DESEJA\s+UTILIZAR\s+ELES\s+EM\s+QUAL\s+FLUXO/i.test(question);
}

function normalizeAreaText(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
}

function hasInitialAreaMenuHeading(message) {
  if (message?.type !== "poll") return false;
  const question = String(message.question || message.prompt || message.text || "").replace(
    /^\s*(?:📎\s*)?OS DADOS DO FLUXO FORAM ELIMINADOS\.\s+OS ANEXOS FORAM TRANSFERIDOS PARA O PRÓXIMO FLUXO\.\s+/iu,
    "",
  );
  const heading = normalizeAreaText(question
    .split(/\r?\n/, 1)[0]
    .replace(/[^\p{L}\p{N}\s]/gu, " "))
    .replace(/\s+/g, " ")
    .trim();
  return heading === "qual area voce deseja acessar";
}

const rootShortcutIds = new Set([
  "start_today_pending_attendance",
  "start_pending_construction_diary",
  "resume_latent_construction_diary",
  "append_today_construction_diary_photos",
  "action_powerbi_dashboard",
  "action_cameras",
  "action_codex",
]);

export function isInitialAreaSelectionMenu(message) {
  return hasInitialAreaMenuHeading(message)
    || (message?.type === "poll" && isRootAreaQuestion(message.question || message.prompt || message.text)
      && Array.isArray(message.options)
      && message.options.some(option => {
        const replyId = String(option.reply || option.id || "").trim().toLowerCase();
        return replyId.startsWith("group_") || rootShortcutIds.has(replyId);
      }));
}

export function showsWeeklyPayslipsInMenu(message, swileVisible, options = message?.options) {
  return isInitialAreaSelectionMenu(message) && (swileVisible === true
    || options?.some(option => normalizeAreaText(option.label).includes("recursos humanos")));
}

export function isDemandsAreaOption(option) {
  return String(option?.reply || option?.id || "").trim().toLowerCase() === "group_demands";
}
