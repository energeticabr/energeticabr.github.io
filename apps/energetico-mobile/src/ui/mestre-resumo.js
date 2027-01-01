export async function openMasterSummary(){
  const dialog = document.createElement('dialog')
  dialog.setAttribute('aria-label', 'Resumo de Mestre Amador')
  dialog.style.cssText = 'width:min(100vw,820px);height:100dvh;max-width:100%;max-height:100%;border:none;padding:0;background:#eaf1f6;color:#102e49'
  dialog.innerHTML = `
    <div style="height:100%;display:flex;flex-direction:column">
      <div style="display:flex;align-items:center;justify-content:space-between;background:#092947;color:white;padding:calc(10px + env(safe-area-inset-top)) 16px 10px">
        <strong>Resumo · Mestre Amador</strong>
        <button style="font:bold 16px system-ui;background:#214764;color:white;border:none;border-radius:12px;padding:10px">Voltar</button>
      </div>
      <div style="overflow:auto;overscroll-behavior:contain;flex:1;padding-bottom:env(safe-area-inset-bottom)">
        <p role="status" style="text-align:center">Abrindo PDF…</p>
      </div>
    </div>`
  const status = dialog.querySelector('p')
  const pages = status.parentElement
  dialog.querySelector('button').onclick = () => dialog.close()
  document.body.append(dialog)
  let task
  dialog.onclose = () => {
    dialog.remove()
    task?.destroy()
  }
  dialog.showModal()
  try {
    const [pdf, worker] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ])
    if (!dialog.open) return
    pdf.GlobalWorkerOptions.workerSrc = worker.default
    task = pdf.getDocument({url: new URL('mestre-amador.pdf', document.baseURI).href})
    const doc = await task.promise
    for (let number = 1; number <= doc.numPages && dialog.open; number++) {
      const page = await doc.getPage(number)
      const viewport = page.getViewport({ scale: 3 })
      const canvas = document.createElement('canvas')
      canvas.width = viewport.width
      canvas.height = viewport.height
      canvas.style.cssText = 'width:100%;display:block;margin-bottom:6px'
      canvas.setAttribute('aria-label', 'Página ' + number)
      await page.render({canvas, viewport}).promise
      pages.append(canvas)
      page.cleanup()
      status.remove()
    }
  } catch {
    if (dialog.open) {
      status.textContent = 'Não foi possível abrir o PDF. Feche e tente novamente.'
      pages.prepend(status)
    }
  }
}
