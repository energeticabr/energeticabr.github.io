import {practiceOrigin,parseBZ,parseBZRow,readingBook} from './caderno-bz.js'
import {courseTraining} from './curso-mestre.js'

export async function promptHash(q){
  const text=q.prompt.normalize('NFC').toLowerCase().replace(/\s+/g,' ').trim()
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
}

function masterEntry([id,topic,difficulty,pending,adapted,figure,hash,length,calculation],prompts){
  if(!/^ma\.enauti\.[a-z0-9.-]+$/.test(id) || !['Fácil','Média','Difícil'].includes(difficulty) ||
     !/^[a-f0-9]{64}$/.test(hash) || typeof pending!=='boolean') throw Error('Cadastro do curso inválido')
  if(!figure && prompts.has(hash)) return null
  prompts.add(hash)
  return {id,topic,difficulty,pending,enauti:true,methodId:hash,length,calculation,
    origin:pending?'eNauti · sem correção':adapted?'eNauti · alternativas adaptadas':'Mestre Amador · eNauti'}
}

function bzEntry([bookId,bookTitle,number,topic,subtopic,cancelled,disputed,length,calculation]){
  if(!/^[a-z0-9-]{1,60}$/.test(bookId) || !Number.isInteger(number) || number<1 ||
     typeof cancelled!=='boolean' || typeof disputed!=='boolean' || (cancelled && disputed) ||
     (bookId!=='01' && !subtopic)) throw Error('Cadastro BZ inválido')
  return {study:readingBook(bookId),id:'bz.caderno.'+bookId+'.'+number,bookId,bookTitle,number,topic,subtopic,cancelled,disputed,
    origin:practiceOrigin(bookId),course:true,bz:true,length,calculation}
}

// Só libera o índice depois de validar a última página da mesma revisão.
// A posição original de uma questão não muda quando o treino exclui duplicatas.
export async function trainingCatalog(request,master,groups,bank,onProgress){
  const first=await request({page:0})
  try{
    return await readCatalog(first,request,master,groups,bank,onProgress)
  }catch(error){
    error.catalog=true
    throw error
  }
}

async function readCatalog(first,request,master,groups,bank,onProgress){
  if(!first?.entries) return master ? courseTraining(first,groups,bank) : parseBZ(first)
  const {revision,total,pageSize,blockSize}=first
  if(!revision || !Number.isSafeInteger(total) || total<1 || !Number.isInteger(pageSize) ||
     pageSize<1 || !Number.isInteger(blockSize) || blockSize<1) throw Error('Índice inválido')
  const prompts=new Set(master ? await Promise.all(bank.map(promptHash)) : [])
  const rows=[]
  const seen=new Set(bank.map(q=>String(q.id)))
  const ids=[]
  const blocks=new Map()
  async function download(block){
    const data=await request({revision,block})
    const start=block*blockSize
    if(data.revision!==revision || data.block!==block || data.details?.length!==Math.min(blockSize,total-start))
      throw Error('Bloco incompleto')
    const items=master ? courseTraining({version:1,items:data.details.filter(q=>q.key!==null),
      study:data.details.filter(q=>q.key===null)},groups,[],true) : data.details.map(parseBZRow)
    const questions=new Map(items.map(q=>[q.id,q]))
    if(questions.size!==items.length || ids.slice(start,start+blockSize).some(id=>!questions.has(id)))
      throw Error('Questões divergentes')
    return questions
  }
  function questionAt(block,id){
    let task=blocks.get(block)
    if(!task){
      task=download(block).catch(error=>{
        if(blocks.get(block)===task) blocks.delete(block)
        throw error
      })
      if(blocks.size>=6) blocks.delete(blocks.keys().next().value)
      blocks.set(block,task)
    }
    return task.then(items=>items.get(id))
  }
  for(let page=0;ids.length<total;page++){
    const data=page ? await request({revision,page}) : first
    if(data.revision!==revision || data.page!==page || data.total!==total ||
       data.pageSize!==pageSize || data.blockSize!==blockSize ||
       !Array.isArray(data.entries) || data.entries.length!==Math.min(pageSize,total-ids.length))
      throw Error('Índice incompleto')
    for(const entry of data.entries){
      const block=Math.floor(ids.length/blockSize)
      const q=master ? masterEntry(entry,prompts) : bzEntry(entry)
      const id=master ? entry[0] : q.id
      if(seen.has(id)) throw Error('Identificador repetido')
      seen.add(id)
      ids.push(id)
      if(!q) continue
      if((master || q.subtopic) && !groups.has(q.topic)) throw Error('Tema desconhecido')
      if(!Number.isInteger(q.length) || q.length<1 || typeof q.calculation!=='boolean') throw Error('Índice inválido')
      q.load=()=>questionAt(block,id)
      rows.push(q)
    }
    onProgress?.(ids.length/total)
  }
  return rows
}
