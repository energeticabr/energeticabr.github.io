// O catálogo do servidor usa os mesmos IDs, alternativas e comentários do app.
import {writeFile, readFile, mkdir, copyFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {questions} from '../../apps/energetico-mobile/src/ui/praticagem.js'
import {expandedBank,displayOptions} from '../../apps/energetico-mobile/src/ui/cadernos-praticagem.js'

const target = resolve(process.argv[2])
const mobile = fileURLToPath(new URL('../../apps/energetico-mobile/',import.meta.url))
const catalog = {}
await mkdir(target,{recursive:true})
for (const q of expandedBank(questions()).items){
  const id = String(q.id)
  if (!/^[a-z0-9.-]+$/.test(id) || id in catalog) throw Error('ID inválido ou repetido: '+id)
  const options = q.options.map(([text,comment])=>[text,comment])
  const entry = {title:q.prompt, topic:q.topic, source:q.source, options}
  if(q.scan) {
    entry.stem = q.stem
    entry.comment = q.comment
    entry.order = displayOptions(q).map(opt=>q.options.indexOf(opt))
    entry.scan = id+'.webp'
    const path = join(mobile,'public',q.scan)
    const file = await readFile(path)
    if(file.toString('ascii',8,12)!=='WEBP' || file.length>2000000)throw Error('Imagem inválida: '+id)
    await copyFile(path,join(target,entry.scan))
  }
  catalog[id] = entry
}
await writeFile(join(target,'questoes.json'),JSON.stringify(catalog))
console.log(Object.keys(catalog).length,'questões disponíveis para consulta.')
