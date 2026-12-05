import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createChatView } from "../src/ui/chat-view.js";

test("the second amount is prefilled and an edited value is sent with the current question token", t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector("main");
  const view = createChatView(root);
  t.after(() => { view.destroy(); dom.window.close(); });
  const replies = [];
  view.on("select-reply", command => replies.push(command));
  view.render({
    sessionStatus: "authenticated", account: { name: "Operador" }, activeFlow: { id: "launch" },
    messages: [{ id: "old-split", role: "assistant", type: "poll", question: "Qual a rubrica?",
      options: [{ label: "MAIS DE UMA RUBRICA", reply: "launch_payroll_split_rubrics:701" }] },
    { id: "split-amount", role: "assistant", type: "poll",
      question: "QUAL O VALOR PARA O SEGUNDO IDFOLHA? SALDO R$ 190,15",
      options: [{ label: "CONFIRMAR R$ 190,15", reply: "launch_payroll_split:abcdef123456:amount:19015" }] }],
  });
  const field = root.querySelector('input[aria-label="Valor em reais"]');
  assert.equal(root.querySelector('[data-reply-id="launch_payroll_split_rubrics:701"]').disabled, true);
  assert.equal(field?.value, "190,15");
  assert.equal(field.inputMode, "decimal");
  field.value = "190,10";
  field.form.requestSubmit();
  assert.equal(replies[0]?.replyId, "launch_payroll_split:abcdef123456:money:190,10");
});
