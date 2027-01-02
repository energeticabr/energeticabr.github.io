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
  if (question.course || question.enauti) {
    field.placeholder = 'Ex.: Como calcular a distância a 12 nós em 30 minutos?'
    const note = document.createElement('small')
    note.textContent = question.bz ? 'Ao enviar, o chat recebe o enunciado e as alternativas desta questão.' : 'Ao enviar, o chat recebe o enunciado e as alternativas desta questão. O PDF completo fica no aparelho.'
    panel.querySelector('summary').after(note)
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

  function message(kind, text) {
    const bubble = document.createElement('div')
    bubble.className = kind
    bubble.textContent = text
    return bubble
  }

  function showReply(answer = '') {
    if (!popup?.open) openPopup()
    const history = popup.querySelector('.reply-history')
    history.replaceChildren()
    for (const turn of turns) {
      history.append(message('reply-user', turn.question))
      if (turn.image) {
        const image = document.createElement('img')
        image.src = turn.image
        image.alt = turn.answer
        image.style.cssText = 'display:block;width:100%;height:auto;border-radius:12px'
        history.append(image)
      }
      history.append(message('reply-text', turn.answer))
    }
    if (!answer) history.append(message('reply-user', field.value.trim()))
    popup.querySelector('.reply-loading').hidden = Boolean(answer)
    const latest = history.lastElementChild.previousElementSibling?.tagName === 'IMG'
      ? history.lastElementChild.previousElementSibling : history.lastElementChild
    popup.scrollTop = Math.max(0, latest.offsetTop - 52)
  }

  function enableResume() {
    if (panel.querySelector('.resume')) return
    const resume = document.createElement('button')
    resume.className = 'resume'
    resume.type = 'button'
    resume.textContent = 'Ver conversa'
    resume.onclick = () => showReply(turns.at(-1).answer)
    panel.querySelector('summary').after(resume)
  }

  if (turns.length) enableResume()

  function openPopup(correction) {
    popup = document.createElement('dialog')
    popup.setAttribute('aria-label','Resposta')
    popup.className = 'reply'
    const close = document.createElement('button')
    close.type = 'button'
    close.setAttribute('aria-label','Voltar à questão')
    close.textContent = '←'
    close.onclick = () => close.parentElement.close()
    const body = document.createElement('div')
    body.className = 'reply-history'
    body.setAttribute('role','log')
    const loading = document.createElement('div')
    loading.className = 'reply-loading'
    loading.setAttribute('role','status')
    loading.innerHTML = loadingIndicatorMarkup('Preparando a resposta…',{showAnchor:true})
    const follow = document.createElement('div')
    follow.className = 'ask'
    follow.append(form)
    popup.append(close,body,loading,follow)
    if (correction) {
      popup.setAttribute('aria-label','Resposta incorreta')
      close.textContent = 'FECHAR'
      close.setAttribute('aria-label','Fechar')
      close.className = 'closeCorrection'
      close.autofocus = true
      const footerClose = document.createElement('button')
      footerClose.type = 'button'
      footerClose.className = 'footerClose'
      footerClose.textContent = 'Fechar'
      footerClose.onclick = () => popup.close()
      submit.before(footerClose)
      popup.addEventListener('close', () => footerClose.remove(), {once:true})
      body.append(correction)
      loading.hidden = true
      field.placeholder = 'Digite sua pergunta sobre esta questão'
    }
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
      const result = await ask({
        ...(question.course || question.enauti ? {
          screen: {
            prompt: question.prompt,
            figure: question.figure || '',
            options: choices.map(option => option[0]),
            source: question.source || '',
            note: question.bz ? question.note : question.reviewNote || '',
            reasons: selected == null ? [] : choices.map((option,index) => question.reasons?.[index] || option[1] || ''),
            pending: Boolean(question.pending)
          }
        } : {}),
        item: String(question.id), order, selected, question: questionText,
        turns: turns.slice(-2).map(({question, answer}) => ({question, answer:answer.slice(0,2400)}))
      }, { signal: controller.signal })
      if (pending !== controller || !dialog.open || !panel.isConnected) return
      const answer = typeof result === 'string' ? result : result?.answer
      if (!answer?.trim()) throw new Error('Resposta vazia')
      if (!popup?.open) return
      progress.acquired()

      progress.complete()
      turns.push({ question:questionText, answer:answer.trim(), image:result.image })
      enableResume()
      showReply(answer.trim())
      field.value = ''
      field.placeholder = 'Pergunte sobre a resposta acima'
      status.textContent = 'Resposta por IA · OpenAI'
    } catch (error) {
      if (pending !== controller || !dialog.open) return
      if (!popup?.open) return
      if (turns.length) showReply(turns.at(-1).answer)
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
    explain(correction) {
      if (popup?.open) popup.close()
      openPopup(correction)
    },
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
