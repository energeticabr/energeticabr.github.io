import { escapeHtml } from "./escape-html.js";

const applyId = /^launch_discount:([a-f0-9]{16}):apply$/;
const rowId = /^launch_discount:([a-f0-9]{16}):line:(\d+):([01])$/;
const reply = option => String(option.reply || option.id || "");

export function renderLaunchDiscountSelection(message, { current, busy }) {
  const options = message.options || [];
  const apply = options.find(option => applyId.test(reply(option)));
  if (!apply) return null;
  const token = applyId.exec(reply(apply))[1];
  const rows = options.flatMap(option => {
    const row = rowId.exec(reply(option));
    if (!row || row[1] !== token) return [];
    const label = String(option.label || option.title || "").replace(/^✅\s*/, "");
    return [`<label class="chat-launch-discount-select__row"><input type="checkbox" name="line" value="${row[2]}"${row[3] === "1" ? " checked" : ""}><span>${escapeHtml(label)}</span></label>`];
  });
  return `<form class="chat-launch-discount-select" data-launch-discount="${escapeHtml(reply(apply))}"${current ? ' data-launch-discount-current="true"' : ''}>
    <fieldset${current && !busy ? "" : " disabled"}>${rows.join("")}
      <button class="chat-launch-discount-select__apply" type="submit" disabled>APLICAR DESCONTO</button>
    </fieldset>
  </form>`;
}

export function createLaunchDiscountSelection(root, emit) {
  let form = null;
  let key = "";
  let selected = new Set();

  function refresh() {
    if (!form) return;
    for (const input of form.querySelectorAll("input")) input.checked = selected.has(input.value);
    form.querySelector("button").disabled = selected.size === 0;
  }

  function sync(state) {
    const poll = [...(state.messages || [])].reverse().find(message => message.role !== "user" && message.type === "poll");
    form = root.querySelector("[data-launch-discount-current]");
    const next = form && state.sessionStatus === "authenticated"
      ? JSON.stringify([state.scopeKey, state.sessionRevision, state.activeFlow?.contextId, poll?.id, form.dataset.launchDiscount])
      : "";
    if (next !== key) {
      key = next;
      selected = new Set(next ? [...form.querySelectorAll("input:checked")].map(input => input.value) : []);
    }
    refresh();
  }

  function change(event) {
    const input = event.target;
    if (!input?.matches?.('[data-launch-discount] input[name="line"]')) return false;
    if (key && input.form === form && !input.matches(":disabled")) {
      if (input.checked) selected.add(input.value);
      else selected.delete(input.value);
      refresh();
    }
    return true;
  }

  function submit(event) {
    if (!event.target?.matches?.("[data-launch-discount]")) return false;
    event.preventDefault();
    if (key && event.target === form && !form.querySelector("fieldset").disabled && selected.size) {
      emit({ type: "select-reply", label: "APLICAR DESCONTO", replyId: `${form.dataset.launchDiscount}:${[...selected].join(",")}` });
    }
    return true;
  }

  return { sync, change, submit };
}
