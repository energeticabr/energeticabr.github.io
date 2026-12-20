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

export function isInitialAreaSelectionMenu(message) {
  return hasInitialAreaMenuHeading(message)
    || (message?.type === "poll" && isRootAreaQuestion(message.question || message.prompt || message.text)
      && Array.isArray(message.options)
      && message.options.some(option => /^group_/i.test(String(option.reply || option.id || "").trim())));
}

export function showsWeeklyPayslipsInMenu(message, swileVisible, options = message?.options) {
  return isInitialAreaSelectionMenu(message) && (swileVisible === true
    || options?.some(option => normalizeAreaText(option.label).includes("recursos humanos")));
}
