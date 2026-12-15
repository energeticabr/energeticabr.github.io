import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createChatView } from "../src/ui/chat-view.js";

const token = "0123456789abcdef";
const option = (action, label, idToken = token) => ({ reply: `launch_discount:${idToken}:${action}`, label });
const poll = (overrides = {}) => ({
  id: "discount-lines", type: "poll", role: "assistant",
  question: "MARQUE AS LINHAS QUE RECEBERÃO O DESCONTO DE R$ 6,00.",
  options: [option("line:0:0", "LINHA 1 — Areia — R$ 20,00"),
    option("line:1:0", "LINHA 2 — Cimento — R$ 40,00"),
    option("line:2:0", "LINHA 3 — Brita — R$ 80,00"),
    option("apply", "APLICAR DESCONTO")],
  ...overrides,
});

function setup(t) {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector("main");
  const view = createChatView(root);
  const replies = [];
  view.on("select-reply", ({ replyId }) => replies.push(replyId));
  t.after(() => { view.destroy(); dom.window.close(); });
  const render = (messages = [poll()], extra = {}) => view.render({
    sessionStatus: "authenticated", activeFlow: { id: "launch", contextId: "launch-id" },
    account: { name: "Teste" }, draft: "", pendingFiles: [], messages, ...extra,
  });
  return { root, render, replies };
}

test("marca e desmarca linhas antes de enviar somente os índices selecionados", t => {
  const { root, render, replies } = setup(t);
  render();
  const button = () => root.querySelector("[data-launch-discount] button");
  assert.equal(button().disabled, true);
  root.querySelector('[value="0"]').closest("label").click();
  root.querySelector('[value="1"]').click();
  root.querySelector('[value="0"]').click();
  root.querySelector('[value="2"]').click();
  assert.deepEqual(replies, []);
  render([poll()], { busyMessage: "Atualizando" });
  assert.deepEqual([...root.querySelectorAll("[data-launch-discount] input:checked")].map(input => input.value), ["1", "2"]);
  button().click();
  assert.deepEqual(replies, [`launch_discount:${token}:apply:1,2`]);
});

test("usa a seleção reenviada pelo servidor, bloqueia histórico e limpa a seleção em novo cartão", t => {
  const { root, render, replies } = setup(t);
  const retried = poll({ id: "discount-retry", options: [option("line:0:1", "✅ LINHA 1 — <Areia>"), option("apply", "APLICAR DESCONTO")] });
  render([retried]);
  assert.equal(root.querySelector("[data-launch-discount] input").checked, true);
  assert.equal(root.querySelector("[data-launch-discount] label span").textContent, "LINHA 1 — <Areia>");
  render([retried], { activeText: { status: "sending" } });
  assert.equal(root.querySelector("[data-launch-discount] fieldset").disabled, true);
  root.querySelector("[data-launch-discount] button").click();
  assert.deepEqual(replies, []);
  render([retried, poll({ id: "discount-new" })]);
  const forms = root.querySelectorAll("[data-launch-discount]");
  assert.equal(forms[0].querySelector("fieldset").disabled, true);
  assert.equal(forms[1].querySelectorAll("input:checked").length, 0);
  assert.equal(forms[1].querySelector("button").disabled, true);
});
