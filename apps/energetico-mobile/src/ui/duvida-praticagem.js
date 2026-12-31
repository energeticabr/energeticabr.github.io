import { loadingIndicatorMarkup } from './loading-indicator.js'
import { beginLoadingTask } from './loading-task.js'
const errors = {
  401: "Entre novamente no PRÁTICOS e tente enviar a pergunta.",
  403: "Esta conta não tem acesso às dúvidas desta questão.",
  404: "Esta questão ainda não está no servidor. Atualize o PRÁTICOS.",
  429: "Muitas perguntas seguidas. Aguarde um minuto antes de tentar novamente."
}

export function installQuestionBox(main, question, choices, ask, turns=[], master=false) {
  const dialog = main.closest('dialog')
  const panel = document.createElement('details')
  panel.className = 'ask'
  panel.innerHTML = `<summary>Perguntar ${master ? 'ao ChatGPT ' : ''}sobre esta questão</summary>
    <form>
      <textarea aria-label="Sua dúvida" placeholder="Ex.: Por que a alternativa B está errada?" rows="2" maxlength="1200" required></textarea>
      <footer>
        <small role="status">Resposta por IA · OpenAI</small>
        <button class="go" type="submit" disabled>Enviar</button>
      </footer>
    </form>`
  main.append(panel)

  const field = panel.querySelector('textarea')
  if (question.course) {
    field.placeholder = 'Ex.: Como calcular a distância a 12 nós em 30 minutos?'
    const note = document.createElement('small')
    note.textContent = 'O ChatGPT não vê o PDF. Inclua na pergunta os dados necessários para resolver a questão.'
    field.before(note)
  }
  const originalPlaceholder = field.placeholder
  const submit = panel.querySelector('button')
  const form = panel.querySelector('form')
  const status = form.querySelector('small')
  const order = choices.map(option => question.options.indexOf(option))
  let pending = null
  let selected = null
  let popup = null
  let disposed = false

  function cancel() {
    pending?.abort()
    pending = null
  }

  function update() {
    field.readOnly = Boolean(pending)
    submit.disabled = !pending && !field.value.trim()
    submit.textContent = pending ? 'Cancelar' : 'Enviar'
  }

  function showReply(answer = '') {
    if (!popup?.open) openPopup()
    const body = popup.querySelector('.reply-text')
    body.hidden = !answer
    if (answer) body.textContent = answer
    popup.querySelector('.reply-loading').hidden = Boolean(answer)
    popup.querySelector('.ask').hidden = !answer
    popup.scrollTop = 0
  }

  function openPopup() {
    popup = document.createElement('dialog')
    popup.setAttribute('aria-label','Resposta')
    popup.className = 'reply'
    const close = document.createElement('button')
    close.type = 'button'
    close.setAttribute('aria-label','Voltar à questão')
    close.textContent = '←'
    close.onclick = () => close.parentElement.close()
    const body = document.createElement('div')
    body.className = 'reply-text'
    const loading = document.createElement('div')
    loading.className = 'reply-loading'
    loading.setAttribute('role','status')
    loading.innerHTML = loadingIndicatorMarkup('Preparando a resposta…',{showAnchor:true})
    const follow = document.createElement('div')
    follow.className = 'ask'
    follow.append(form)
    popup.append(close,loading,body,follow)
    dialog.after(popup)
    const current = popup
    current.onclick = event => {
      if (event.target !== current) return
      const box = current.getBoundingClientRect()
      if (event.clientX < box.left || event.clientX > box.right ||
          event.clientY < box.top || event.clientY > box.bottom) current.close()
    }
    current.onclose = () => restore(current)
    current.showModal()
  }

  function restore(current) {
    current.remove()
    if (current !== popup) return
    popup = null
    panel.append(form)
    field.placeholder = originalPlaceholder
    if (pending) {
      cancel()
      update()
      status.textContent = 'Envio interrompido.'
    }
  }

  field.oninput = update
  panel.ontoggle = () => {
    if (!panel.open && pending) {
      cancel()
      update()
      status.textContent = 'Envio interrompido.'
    }
  }
  form.onsubmit = async event => {
    event.preventDefault()
    if (disposed || !dialog.open) return
    if (pending) {
      cancel()
      update()
      status.textContent = 'Envio interrompido.'
      return
    }
    const questionText = field.value.trim()
    if (!questionText || questionText.length > field.maxLength) return
    const controller = new AbortController()
    pending = controller
    update()
    field.blur()
    status.textContent = 'Analisando a questão…'
    showReply()
    const progress = beginLoadingTask(popup.querySelector('.reply-loading'), {signal:controller.signal})
    progress.prepared()
    const timer = setTimeout(() => controller.abort(), 55000)
    try {
      const answer = await ask({
        item: String(question.id), order, selected, question: questionText,
        turns: turns.slice(-2)
      }, { signal: controller.signal })
      if (pending !== controller || !dialog.open || !panel.isConnected) return
      if (!answer?.trim()) throw new Error('Resposta vazia')
      if (!popup?.open) return
      progress.acquired()
      showReply(answer.trim())
      progress.complete()
      turns.push({ question:questionText, answer:answer.slice(0,2400) })
      if (turns.length>2) turns.shift()
      field.value = ''
      field.placeholder = 'Pergunte sobre a resposta acima'
      status.textContent = 'Resposta por IA · OpenAI'
    } catch (error) {
      if (pending !== controller || !dialog.open) return
      if (!popup?.open) return
      const previous = popup.querySelector('.reply-text').textContent
      if (previous) showReply(previous)
      else {
        popup.close()
        if (popup) restore(popup)
      }
      status.textContent = errors[error.status] || (controller.signal.aborted
        ? 'A resposta demorou demais. Tente novamente.'
        : 'Não foi possível obter a resposta. Confira a conexão e tente novamente.')
    } finally {
      progress.stop()
      clearTimeout(timer)
      if (pending === controller) {
        pending = null
        update()
      }
    }
  }
  return {
    answered(index) {
      selected = index
      panel.open = false
    },
    dispose() {
      disposed = true
      cancel()
      popup?.close()
    }
  }
}
