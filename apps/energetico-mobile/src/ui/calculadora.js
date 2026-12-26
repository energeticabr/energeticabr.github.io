const operators={
  '+':[1,(a,b)=>a+b], '−':[1,(a,b)=>a-b],
  '×':[2,(a,b)=>a*b], '÷':[2,(a,b)=>a/b],
  'xʸ':[3,(a,b)=>a**b], 'ʸ√x':[3,(a,b)=>a<0 && b%2 ? -((-a)**(1/b)) : a**(1/b)],
  EE:[4,(a,b)=>a*10**b]
}

function factorial(n){
  if(!Number.isInteger(n)||n<0||n>170) return NaN
  let result=1
  for(let i=2;i<=n;i++) result*=i
  return result
}

function format(n){
  if(!Number.isFinite(n)) throw new RangeError()
  return String(Number(n.toPrecision(14))).replace('.',',')
}

export function calculator(){
  let value='0', stack=[], fresh=true, done=false, degrees=true, second=false, memory=0
  const history=[]
  function reduce(priority){
    while(stack.length && stack.at(-1)!=='(' && operators[stack.at(-1)][0]>=priority){
      const op=stack.pop()
      value=format(operators[op][1](stack.pop(),Number(value.replace(',','.'))))
    }
  }
  function press(key){
    const unit=degrees?Math.PI/180:1
    const functions={
      '±':x=>-x, '1/x':x=>1/x, 'x²':x=>x*x, 'x³':x=>x**3,
      '√':Math.sqrt, '∛':Math.cbrt, 'x!':factorial,
      ln:Math.log, log:Math.log10, 'eˣ':Math.exp, '10ˣ':x=>10**x,
      sen:x=>Math.sin(x*unit), cos:x=>Math.cos(x*unit), tg:x=>Math.tan(x*unit),
      asin:x=>Math.asin(x)/unit, acos:x=>Math.acos(x)/unit, atan:x=>Math.atan(x)/unit,
      senh:Math.sinh, cosh:Math.cosh, tgh:Math.tanh,
      asinh:Math.asinh, acosh:Math.acosh, atanh:Math.atanh,
      π:()=>Math.PI,e:()=>Math.E,Rand:Math.random,mr:()=>memory
    }
    try{
      if(key==='AC'||value==='Erro'){
        stack=[]
        value='0'
        fresh=true
        done=false
      }
      const n=Number(value.replace(',','.'))
      if(key==='Deg'||key==='Rad') degrees=!degrees
      else if(key==='2nd') second=!second
      else if(key==='mc') memory=0
      else if(key==='m+'||key==='m-') memory+=key==='m+'?n:-n
      else if(/^\d$|^,$/.test(key)){
        if(fresh||value==='0') value=''
        if(key===',' && !value.includes(',')) value=(value||'0')+','
        if(key!==',' && value.length<15) value+=key
        fresh=done=false
      }else if(key==='⌫'){
        value=fresh?'0':value.slice(0,-1)
        if(!Number.isFinite(Number(value.replace(',','.')))) value='0'
        done=false
      }else if(key==='('){
        if(!fresh || done) stack.push(n,'×')
        stack.push('(')
        value='0'
        fresh=true
        done=false
      }else if(Object.hasOwn(operators,key)){
        if(fresh && stack.at(-1) in operators){
          stack.pop()
          value=format(stack.pop())
        }
        reduce(operators[key][0])
        stack.push(Number(value.replace(',','.')),key)
        fresh=true
        done=false
      }else if(key==='='||key===')'){
        const expression=[...stack,value].join(' ').replaceAll('.',',') + ')'.repeat(stack.filter(item=>item==='(').length)
        if(key===')'&&!stack.includes('(')) return
        do{
          reduce(0)
          stack.pop()
        }while(key==='='&&stack.length)
        if(key==='=') history.unshift(expression+' = '+value)
        fresh=true
        done=key==='='
      }else if(key==='%'){
        value=format(n/100*(['+','−'].includes(stack.at(-1))?stack.at(-2):1))
        fresh=false
      }else if(Object.hasOwn(functions,key)){
        value=format(functions[key](n))
        fresh=key!=='±'
        done=false
      }
    }catch{
      stack=[]
      value='Erro'
      fresh=true
      done=false
    }
  }
  return {press, read:()=>({value,second,degrees,expression:done?history[0]?.split(' = ')[0]:stack.join(' ').replaceAll('.',','),history})}
}

export function calculatorButton(){
  const button=document.createElement('button')
  button.dataset.calc=''
  button.setAttribute('aria-label','Calculadora')
  button.innerHTML='<svg width="23" height="25" viewBox="0 0 24 26" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="1" width="18" height="24" rx="4"/><path d="M7 6h10M7 11h2m2 0h2m2 0h2M7 15h2m2 0h2m2 0h2M7 19h2m2 0h2m2 0h2"/></svg>'
  const model=calculator()
  button.onclick=()=>{
    const dialog=document.createElement('dialog')
    dialog.className='marineCalc'
    dialog.setAttribute('aria-label','Calculadora científica')
    dialog.innerHTML=`<style>
      dialog.marineCalc{background:#081f31;color:white;border:none;border-radius:22px;padding:14px;width:min(430px,94vw);box-sizing:border-box;max-height:92dvh;overflow:auto;font:500 16px system-ui}
      .marineCalc::backdrop{background:#00142899}
      .marineCalc header,.marineCalc section{display:flex;align-items:center;justify-content:space-between;gap:6px;background:none;padding:0;position:static}
      .marineCalc button{margin:0;padding:0;width:auto;min-width:0;min-height:0;height:clamp(36px,6.1dvh,54px);border:0;border-radius:13px;background:#23435c;color:white;font:600 clamp(12px,3.5vw,16px) system-ui;box-shadow:none;touch-action:manipulation}
      .marineCalc header button{padding:0 10px;height:36px}
      .marineCalc output,.marineCalc small{display:block;text-align:right;overflow:auto;white-space:nowrap}
      .marineCalc output{font-size:clamp(27px,7vw,40px);margin-bottom:8px}
      .marineCalc small{color:#b7d9eb;min-height:20px;margin-top:8px}
      .marineCalc section{display:grid;grid-template-columns:repeat(6,1fr);margin-top:6px}
      .marineCalc section:last-child{grid-template-columns:repeat(4,1fr)}
      .marineCalc section:last-child button{font-size:21px;background:#365771}
      .marineCalc section:last-child button:nth-child(4n){background:#ffb552;color:#10263a}
      .marineCalc button[aria-pressed=true],.marineCalc button:active{background:#098383}
      .marineCalc pre{white-space:pre-wrap;max-height:110px;overflow:auto}
    </style><header><button>Histórico</button><strong></strong><button aria-label="Fechar calculadora">✕</button></header><pre hidden></pre><small></small><output></output><section></section><section></section>`
    const [historyButton,close]=dialog.querySelectorAll('button')
    const list=dialog.querySelector('pre')
    historyButton.onclick=()=>{list.hidden=!list.hidden}
    close.onclick=()=>dialog.close()
    dialog.onclose=()=>dialog.remove()
    const [science,basic]=dialog.querySelectorAll('section')
    function keys(group,labels){
      for(const label of labels.split(' ')){
        const key=document.createElement('button')
        key.textContent=label
        key.onclick=()=>input(key.textContent)
        group.append(key)
      }
    }
    keys(science,'( ) mc m+ m- mr 2nd x² x³ xʸ eˣ 10ˣ 1/x √ ∛ ʸ√x ln log x! sen cos tg e EE Rand senh cosh tgh π Rad')
    keys(basic,'⌫ AC % ÷ 7 8 9 × 4 5 6 − 1 2 3 + ± 0 , =')
    function input(key){
      if(key) model.press(key)
      const state=model.read()
      dialog.querySelector('output').textContent=state.value
      dialog.querySelector('small').textContent=state.expression||''
      dialog.querySelector('strong').textContent=state.degrees?'Graus':'Radianos'
      science.lastChild.textContent=state.degrees?'Rad':'Deg'
      science.children[6].setAttribute('aria-pressed',String(state.second))
      const labels=state.second?'asin acos atan asinh acosh atanh':'sen cos tg senh cosh tgh'
      labels.split(' ').forEach((label,i)=>{science.children[[19,20,21,25,26,27][i]].textContent=label})
      list.textContent=state.history.slice(0,20).join('\n')||'Sem cálculos'
    }
    dialog.onkeydown=event=>{
      const key=({Enter:'=',Backspace:'⌫',Delete:'AC','*':'×','/':'÷','-':'−','.':','})[event.key]||event.key
      if(/^[0-9+,()%=×÷−⌫]$|^AC$/.test(key)){
        event.preventDefault()
        input(key)
      }
    }
    input()
    document.body.append(dialog)
    dialog.showModal()
  }
  return button
}
