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
  let tokens=[], entry='', result='', degrees=true, second=false, memory=0
  const history=[]
  const symbols={'xʸ':'^','ʸ√x':'√',EE:'E'}
  const pending=()=>tokens.at(-1)==='(' || Object.hasOwn(operators,tokens.at(-1))
  const display=items=>items.map(t=>t.label??symbols[t]??t).join('')
  const expression=()=>display(tokens)+entry
  const number=text=>({numeric:true,label:text, evaluate:()=>Number(text.replace(',','.'))})
  function commit(){
    if(entry) tokens.push(number(entry))
    entry=''
  }
  function clear(){
    tokens=[]
    entry=result=''
  }
  function evaluate(items){
    let index=0
    function parse(minPriority){
      const item=items[index++]
      let value
      if(item==='('){
        value=parse(0)
        if(items[index]===')') index++
      }else value=item.evaluate()
      while(Object.hasOwn(operators,items[index])){
        const [priority,apply]=operators[items[index]]
        if(priority<minPriority) break
        index++
        value=apply(value,parse(priority+1))
      }
      return value
    }
    return parse(0)
  }
  function operand(){
    commit()
    if(!tokens.length || pending()) return number('0')
    if(tokens.at(-1)!==')') return tokens.pop()
    let depth=0, start=tokens.length
    do{
      start--
      if(tokens[start]===')') depth++
      if(tokens[start]==='(') depth--
    }while(depth)
    const group=tokens.splice(start)
    return {label:display(group),evaluate:()=>evaluate(group)}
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
      if(key==='AC'||result==='Erro') clear()
      if(key==='Deg'||key==='Rad') degrees=!degrees
      else if(key==='2nd') second=!second
      else if(key==='mc') memory=0
      else if(key==='m+'||key==='m-'){
        if(pending() && !entry) return
        const current=operand()
        tokens.push(current)
        memory+=(key==='m+'?1:-1)*current.evaluate()
      }else if(/^\d$|^,$/.test(key)){
        if(result) clear()
        if(!entry && tokens.length && !pending()) tokens.push('×')
        if(key===',' && !entry.includes(',')) entry=(entry||'0')+','
        if(key!==',' && entry.length<15) entry=(entry==='0'?'':entry)+key
      }else if(key==='⌫'){
        if(result) clear()
        else if(entry) entry=entry.slice(0,-1)
        else{
          const last=tokens.pop()
          if(last?.numeric) entry=last.label.slice(0,-1)
        }
      }else if(key==='('){
        commit()
        if(tokens.length && !pending()) tokens.push('×')
        tokens.push('(')
        result=''
      }else if(Object.hasOwn(operators,key)){
        commit()
        if(!tokens.length) tokens.push(number('0'))
        if(tokens.at(-1)==='('){
          if(key!=='−') return
          tokens.push(number('0'))
        }
        if(pending()) tokens.pop()
        tokens.push(key)
        result=''
      }else if(key===')'||key==='='){
        commit()
        if(pending() || result) return
        const open=tokens.filter(t=>t==='(').length-tokens.filter(t=>t===')').length
        if(key===')'){
          if(open) tokens.push(')')
          return
        }
        if(!tokens.length) tokens.push(number('0'))
        result=expression()+')'.repeat(open)
        const answer=format(evaluate(tokens))
        history.unshift(result+' = '+answer)
        tokens=[number(answer)]
      }else if(['π','e','Rand','mr'].includes(key)){
        if(result) clear()
        commit()
        if(tokens.length && !pending()) tokens.push('×')
        const constant=number(format(functions[key]()))
        if(key==='π'||key==='e') constant.label=key
        tokens.push(constant)
      }else if(key==='%'||Object.hasOwn(functions,key)){
        const arg=operand()
        const relative=key==='%' && ['+','−'].includes(tokens.at(-1))
        const base=relative?tokens.slice(tokens.lastIndexOf('(')+1,-1):null
        const apply=key==='%'?x=>x/100*(base?evaluate(base):1):functions[key]
        const suffix={'x²':'²','x³':'³','x!':'!','%':'%'}[key]
        const prefix={'±':'−','1/x':'1/','eˣ':'e^','10ˣ':'10^'}[key]??key
        const label=suffix?arg.label+suffix:prefix+'('+arg.label+')'
        tokens.push({label,evaluate:()=>apply(arg.evaluate())})
        result=''
      }
    }catch{
      clear()
      result='Erro'
    }
  }
  return {press,read:()=>({
    value:result==='Erro'?'Erro':expression()||'0',
    expression:result==='Erro'?'':result,second,degrees,history
  })}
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
      dialog.marineCalc{background:#081f31;color:white;border:none;border-radius:22px;margin:auto;box-sizing:border-box;
        width:calc(100vw - 12px);height:calc(100dvh - 12px);max-width:none;max-height:none;
        padding:max(8px,env(safe-area-inset-top)) max(10px,env(safe-area-inset-right)) max(8px,env(safe-area-inset-bottom)) max(10px,env(safe-area-inset-left));
        overflow:auto;font:500 16px system-ui}
      dialog.marineCalc[open]{display:flex;flex-direction:column;container-type:size}
      /* Dez linhas de teclas. Reserve espaço para cabeçalho, visor e intervalos. */
      @supports (height:1cqh){
        .marineCalc section{--key-height:clamp(34px, min(5.8cqh, calc(10cqh - 23px)), 68px)}
      }
      .marineCalc::backdrop{background:#020b12f5}
      .marineCalc > *{flex:none;min-width:0}
      .marineCalc header,.marineCalc section{display:flex;align-items:center;justify-content:space-between;gap:6px;background:none;padding:0;position:static}
      .marineCalc button{margin:0;padding:0;width:auto;min-width:0;min-height:0;height:var(--key-height,clamp(34px,5dvh,68px));border:0;border-radius:999px;background:#23435c;color:white;font:500 clamp(12px,3.5vw,16px) system-ui;box-shadow:none;touch-action:manipulation}
      .marineCalc header button{padding:0 10px;height:36px}
      .marineCalc output,.marineCalc small{display:block;text-align:right;overflow:auto;white-space:nowrap}
      .marineCalc output{font-size:clamp(34px,min(12.5vw,10dvh),96px);line-height:1.15;margin-bottom:8px}
      .marineCalc small{color:#b7d9eb;min-height:20px;margin-top:auto;padding-top:8px}
      .marineCalc section{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));margin-top:6px}
      .marineCalc section:last-child{grid-template-columns:repeat(4,minmax(0,1fr))}
      .marineCalc section:last-child button{font-size:clamp(19px,5vw,26px);background:#365771}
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
      const output=dialog.querySelector('output')
      output.textContent=state.value
      output.scrollLeft=output.scrollWidth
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
    document.body.append(dialog)
    dialog.showModal()
    input()
  }
  return button
}
