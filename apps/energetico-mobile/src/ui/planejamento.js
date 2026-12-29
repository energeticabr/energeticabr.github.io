export function showStudyPlan(main){
  const options = Array.from({length:18}, (_,index) =>
    `<option value="${index+1}">Semana ${index+1}</option>`)
  main.innerHTML = `
    <h1>Planejamento semanal</h1>
    <div class="themeTitle">
      <select aria-label="Semana de estudo">
        ${options.join('')}
        <option value="intro1">Orientações · 1 a 5</option>
        <option value="intro2">Orientações · 6 a 18</option>
      </select>
      <button data-zoom>Ampliar</button>
    </div>
    <div data-sheet style="overflow:auto;max-height:65dvh;min-width:0">
      <img style="display:block;width:100%;max-width:none;height:auto">
    </div>
    <div style="display:flex;gap:10px">
      <button data-prev>Anterior</button>
      <button data-next>Próxima</button>
    </div>`
  const picker = main.querySelector('select')
  const sheet = main.querySelector('[data-sheet]')
  const image = sheet.querySelector('img')
  const zoom = main.querySelector('[data-zoom]')
  const prev = main.querySelector('[data-prev]')
  const next = main.querySelector('[data-next]')
  function render(){
    const index = picker.selectedIndex
    prev.disabled = index === 0
    next.disabled = index === picker.length-1
    image.alt = 'PSCPP 2027 · '+picker.selectedOptions[0].text
    image.src = import.meta.env.BASE_URL+'plano18/'+picker.value+'.png'
    sheet.scrollTo(0,0)
  }
  zoom.onclick = ()=>{
    const expand = image.style.width === '100%'
    image.style.width = expand ? 'max(100%, 1100px)' : '100%'
    zoom.textContent = expand ? 'Reduzir' : 'Ampliar'
  }
  prev.onclick = ()=>{
    picker.selectedIndex--
    render()
  }
  next.onclick = ()=>{
    picker.selectedIndex++
    render()
  }
  picker.onchange = render
  render()
}
