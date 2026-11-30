const documentWithMask = /^(?:[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}|[0-9]{2}\.[0-9]{3}\.[0-9]{3}\/[0-9]{4}-[0-9]{2})$/;
const digitsOnly = value => value.replace(/[^0-9]/g, '');

export function normalizePixKey(value) {
  return documentWithMask.test(value) ? digitsOnly(value) : value;
}

function displayKey(value) {
  if (!/^[0-9]{4,14}$/.test(value)) return value;
  if (value.length <= 11) {
    const [first, middle, last, check] = value.match(/[0-9]{1,3}/g);
    return [first, middle, last].filter(Boolean).join('.') + (check ? `-${check}` : '');
  }
  return `${value.slice(0, 2)}.${value.slice(2, 5)}.${value.slice(5, 8)}/${value.slice(8, 12)}`
    + (value.length > 12 ? `-${value.slice(12)}` : '');
}

export function bindPixKeyInput(field) {
  const maxKeyLength = field.maxLength;
  let displayed = field.value;
  let hasMask = false;
  let selection;

  function render(value, caret = value.length) {
    displayed = displayKey(value);
    hasMask = displayed !== value;
    field.maxLength = maxKeyLength + displayed.length - value.length;
    if (field.value === displayed) return;
    field.value = displayed;
    let position = caret;
    if (hasMask) {
      position = 0;
      while (caret > 0 && position < displayed.length) {
        if (/[0-9]/.test(displayed[position])) caret -= 1;
        position += 1;
      }
    }
    field.setSelectionRange(position, position);
  }

  function rememberEdit(event) {
    if (event.isComposing) return;
    if (field.value !== displayed) hasMask = false;
    selection = { start: field.selectionStart, end: field.selectionEnd };
  }
  field.addEventListener('beforeinput', rememberEdit);
  field.addEventListener('compositionstart', rememberEdit);

  function update(event) {
    if (event.isComposing) return;
    const previousSelection = selection;
    selection = undefined;
    let value = field.value;
    if (value === displayed) return;
    let caret = field.selectionStart;
    if (hasMask && previousSelection && event.inputType !== 'insertReplacementText') {
      // Only the edited range comes from the new value. Outside it, discard
      // the separators inserted by the mask and keep the original digits.
      const suffix = value.slice(caret);
      const previousEnd = displayed.length - suffix.length;
      if (previousEnd >= 0 && displayed.endsWith(suffix)) {
        let start = 0;
        const limit = Math.min(previousSelection.start, caret, previousEnd);
        while (start < limit && displayed[start] === value[start]) start += 1;
        let before = digitsOnly(displayed.slice(0, start));
        let after = digitsOnly(displayed.slice(previousEnd));
        const inserted = value.slice(start, caret);
        const removed = displayed.slice(start, previousEnd);
        if (previousSelection.start === previousSelection.end && !inserted && removed && !digitsOnly(removed)) {
          if (event.inputType === 'deleteContentBackward') before = before.slice(0, -1);
          if (event.inputType === 'deleteContentForward') after = after.slice(1);
        }
        value = before + inserted + after;
        caret = before.length + inserted.length;
      }
    }
    const raw = normalizePixKey(value);
    render(raw, raw === value ? caret : digitsOnly(value.slice(0, caret)).length);
  }

  field.addEventListener('input', update);
  field.addEventListener('compositionend', update);
  return {
    read() {
      if (hasMask && field.value === displayed) return digitsOnly(displayed);
      return normalizePixKey(field.value.trim());
    },
    set(value) { render(normalizePixKey(value)); },
  };
}
