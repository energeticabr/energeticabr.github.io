import { reserve,axis,curriculum } from './recorte.js'
import { hydrodynamics } from './manobra.js'
import { navigation } from './navegacao.js'
import { rules } from './regras.js'
import { economy } from './economia.js'
import { legal } from './direito.js'
import { commercial } from './comercio.js'
import { bridge } from './ambiente.js'

import { advancedScenarios } from './avancadas.js'
export const totalSize=16000
export function distribution(exams,size=totalSize,quotas=reserve,legacy=true){
  const history=new Map()
  for(const exam of exams){
    if(!exam.code.startsWith('dpc')) continue
    for(const q of exam.active) {
      const topic=legacy ? q.seedTopic ?? q.topic : q.topic
      const area=axis[topic] ?? topic
      history.set(area,(history.get(area)??0)+1)
    }
  }
  const historical=[...history.values()].reduce((a,b)=>a+b,0)
  const dedicated=Object.values(quotas).reduce((a,b)=>a+b,0)
  const slots=size-dedicated
  const targets=new Map()
  const remainders=[]
  let remaining=slots
  for(const [topic,hits] of history){
    const product=slots*hits
    const base=Math.floor(product/historical)
    remainders.push([topic,product%historical])
    targets.set(topic,base)
    remaining-=base
  }
  for(const [topic] of remainders.sort((a,b)=>b[1]-a[1]).slice(0,remaining)){
    targets.set(topic,targets.get(topic)+1)
  }
  for(const [topic,n] of Object.entries(quotas)) targets.set(topic,(targets.get(topic)??0)+n)
  return {targets,history,historical,dedicated,slots}
}

export const format=n=>Number(n.toFixed(3)).toString().replace('.',',')
export function authoring(chapters=[hydrodynamics,navigation,rules,economy,legal,bridge]){
  const groups=new Map()
  function series(topic,key,source,limit,gen){
    const rows=[]
    if(!groups.has(topic)) groups.set(topic,[])
    groups.get(topic).push(rows)
    const stems=new Set()
    for(const [index,prompt,options] of gen){
      if(stems.has(prompt) || new Set(options.map(o=>o[0])).size!==4) continue
      stems.add(prompt)
      rows.push({topic,source:curriculum+' · '+source,prompt,options,id:'ps27.'+key+'.'+index,family:key})
      if(rows.length>=limit) break
    }
    if(!rows.length) throw Error(key+' sem casos válidos')
  }

  // Os distratores vêm de contas concorrentes. Eliminar coincidências após arredondar.
  function calculation(topic,key,source,limit,build){
    function* problems(){
      for(let i=0;i<400;i++){
        const a=i%13+3,b=Math.floor(i/13)%13+2,c=(i*7+Math.floor(i/13)*3)%11+2
        const [prompt,unit,values,reason,errors]=build(a,b,c,i)
        if(values.some(n=>!Number.isFinite(n))) throw Error(key+' inválida')
        const answers=values.map(n=>format(n)+unit)
        const [principle,formula]=reason.split('\n')
        const solution=principle+'\n'+(formula ? formula+' → ' : 'Resultado: ')+answers[0]+'.'
        const options=answers.map((text,k)=>[text,k ? errors[k-1]+' '+principle : solution])
        yield [i,prompt,options]
      }
    }
    series(topic,key,source,limit,problems())
  }

  // Três decisões independentes por item. Cada conjunto aparece uma única vez,
  // e cada erro aponta exatamente para os casos trocados.
  function cases(topic,key,source,task,lines,limit=Infinity){
    const facts=lines.trim().split('\n').map(line=>line.trim().split('|'))
    const labels=new Set()
    for(const row of facts){
      if(row.length!==3 || labels.has(row[1])) throw Error(key+' · '+row[1])
      labels.add(row[1])
    }
    function* problems(){
      const triples=[]
      for(let a=0;a<facts.length;a++)
        for(let b=a+1;b<facts.length;b++)
          for(let c=b+1;c<facts.length;c++) triples.push([a,b,c])
      // Embaralhamento determinístico para distribuir os casos sem mudar IDs.
      let seed=1597
      for(let i=triples.length-1;i>0;i--){
        seed=seed*16807%2147483647
        const j=seed%(i+1)
        ;[triples[i],triples[j]]=[triples[j],triples[i]]
      }
      for(const indexes of triples){
        const rows=indexes.map(i=>facts[i])
        const offset=(indexes[0]*3+indexes[1]+indexes[2]*7)%3
        if(offset) rows.push(...rows.splice(0,offset))
        const prompt=task+'\n'+rows.map(([stem],i)=>['I','II','III'][i]+' · '+stem).join('\n')
        const explanation=rows.map(([,label,why],i)=>['I','II','III'][i]+' · '+label+': '+why+'.')
        const choices=[[0,1,2],[0,2,1],[2,1,0],[1,0,2]].map((order,alternative)=>{
          const text=order.map(i=>rows[i][1]).join(' / ')
          const wrong=order.flatMap((j,k)=>{
            if(j===k) return []
            const position=['I','II','III'][k]
            const [,expected,why]=rows[k]
            const [,selected,other]=rows[j]
            return [position+' · A opção indica '+selected+', mas o caso pede '+expected+': '+why+'. Para identificar '+selected+', observe outro indício: '+other+'.']
          })
          return [text,alternative ? wrong.join('\n') : explanation.join('\n')]
        })
        yield [indexes.join('-'),prompt,choices]
      }
    }
    series(topic,key,source,limit,problems())
  }
  for(const chapter of chapters) chapter(calculation,cases)
  return groups
}

export function completeBank(items,exams){
  const family=authoring()
  const base=fill(items.filter(q=>!q.supplement),distribution(exams).targets,family,true)
  const used=new Set(base.map(q=>q.id))
  for(const [area,groups] of family) family.set(area,groups.map(rows=>rows.filter(q=>!used.has(q.id))))
  const {targets}=distribution(exams,760,{},false)
  const extra=fill(items.filter(q=>q.supplement),targets,family,false)
  const dedicated=authoring([commercial])
  const cases=[...dedicated.values()].flat(2)
  if(cases.length!==140) throw Error('Cobertura incompleta em economia ou direito')
  const advanced=[...authoring([advancedScenarios]).values()].flat(2)
  return [...base,...extra,...cases,...advanced]
}

function fill(items,targets,family,legacy){
  const added=[]
  for(const q of items){
    const topic=legacy ? q.seedTopic ?? q.topic : q.topic
    const key=axis[topic] ?? topic
    if(!targets.has(key)) throw Error('Fora do recorte: '+key)
    targets.set(key,targets.get(key)-1)
  }
  for(const [topic,amount] of targets){
    const groups=family.get(topic)??[]
    let left=amount
    if(left<0) throw Error('Excesso: '+topic)
    for(let round=0;left && groups.some(rows=>rows.length>round);round++){
      for(const rows of groups){
        if(rows[round]) {
          added.push(rows[round])
          if(--left===0) break
        }
      }
    }
    if(left) throw Error('Faltam '+left+' em '+topic)
  }
  return added
}
