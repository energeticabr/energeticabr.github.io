export const NB_PORTAL_APP = "nb-participacoes";
const variant = import.meta.env?.VITE_NB_VARIANT ?? globalThis.process?.env?.NB_VARIANT;
export const PRACTICE_ONLY = variant === "praticos";
export const NB_APP_NAME = PRACTICE_ONLY ? "PRÁTICOS" : "NBPAR";
export const NB_BUNDLE_ID = PRACTICE_ONLY ? "br.com.energetica.nbparticipacoes" : "br.com.energetica.nbpar";
export const NB_PORTAL_HEADER = "X-Portal-App";
export const NB_AREA_IDS = new Set(["group_nb_participacoes", "group_personal_expenses"]);
