import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

test("PRÁTICOS exibe apenas os dois acessos náuticos", async () => {
  process.env.NB_VARIANT = "praticos";
  const { renderChatMarkup } = await import("../src/ui/chat-view.js");
  const markup = renderChatMarkup({
    sessionStatus: "authenticated", account: { name: "Teste" },
    activeFlow: { id: "personal_expenses", title: "GASTOS PESSOAIS" },
    messages: [{ role: "assistant", type: "poll", question: "QUAL ÁREA VOCÊ DESEJA ACESSAR?",
      options: [{ id: "group_nb_participacoes", label: "NB PARTICIPAÇÕES" }] }],
  }, { portalApp: "nb-participacoes" });
  const { document } = new JSDOM(markup).window;
  assert.equal(document.querySelector("header .nb-brand-mark").textContent, "⚓");
  assert.equal(document.querySelector("header strong").textContent, "PRÁTICOS");
  const menu = document.querySelector(".chat-transcript");
  assert.deepEqual([...menu.querySelectorAll("button")].map(button => button.dataset.action),
    ["open-praticagem", "open-mestre"]);
  assert.doesNotMatch(document.body.textContent, /NB PARTICIPAÇÕES|GASTOS PESSOAIS|Aluguéis/);
});
