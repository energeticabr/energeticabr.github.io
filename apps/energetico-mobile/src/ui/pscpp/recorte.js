// O índice é o número impresso, não a posição no vetor filtrado.
// Recorte de estudo do Anexo 2-A, revisão de abril de 2026.
const exclude = {
  mb15: [5,7,19,42], // lei ambiental avulsa, dotação de sobrevivência, IMDG e esfera celeste
  cpa19: ['3.17','3.18','3.19','3.20'], // sobrevivência e pesca de subsistência
  transp: [21,22,23,24,25,26,27,28,34,45,50,51,57,59,62,63,67,69],
  // Certificados e dimensões de equipamentos específicos de edições substituídas.
  dpc2008:[44],
}
const procedure=new Set(['dpc2006-11','dpc2008-33','dpc2008-56','dpc2011-36','dpc2012-36','dpc2012-37'])
export function inProgram(q){
  return !exclude[q.collection]?.includes(q.number.includes('.')?q.number:Number(q.number))
}
// Prevalece o conceito que resolve o item, não a obra ou a situação usada no preâmbulo.
const bySubject={
  'Correntes':['pscpp-estudo-v07','pscpp-estudo-v08','pscpp-estudo-v10','dpc2006-39','dpc2008-5','dpc2011-32','dpc2012-25','dpc2012-40',
    'mb15-50','cpa19-3.5','cpa24-16','ca22b-25','ca23a-19'],
  'Manobra':['dpc2008-14','dpc2008-17','dpc2008-18','dpc2008-61','dpc2011-21',
    'dpc2011-25','dpc2011-29','dpc2011-34','dpc2011-35','dpc2012-7','mb15-8','mb15-25','mb15-46','transp-53'],
  'Hidrodinâmica':['dpc2006-16','dpc2006-29','dpc2006-30','dpc2006-37','dpc2006-43',
    'dpc2008-15','dpc2008-30','dpc2008-20','dpc2011-7','dpc2011-37','dpc2012-41'],
  'Águas rasas':['dpc2006-12','dpc2006-33','dpc2006-42','dpc2008-4','dpc2008-42',
    'dpc2011-9','dpc2011-41','dpc2012-5','transp-58'],
  'Rebocadores':['dpc2006-19','dpc2006-20','dpc2008-13','dpc2008-45'],
  'Praticagem':['pscpp-estudo-l01','pscpp-estudo-l02','pscpp-estudo-l03','dpc2006-10','dpc2006-24','dpc2008-29','dpc2008-62','dpc2011-40'],
  'Estabilidade':['dpc2006-48','dpc2011-2'],
  'Balizamento':['dpc2006-4','dpc2006-58','dpc2008-60'],
  'Radar':['pscpp-estudo-v05','pscpp-estudo-v06','dpc2008-68','dpc2012-27','cpa19-2.3'],
  'Comunicações':['dpc2008-51','ca25a-15'],
  'Marés':['mb15-28'],
  'Navegação':['dpc2011-3','dpc2011-18','dpc2011-47','dpc2012-26','transp-36',
    'cpa19-2.12','cpa23-7','cpa23-21','ca22a-7','ca22a-14','ca22a-31','ca23a-17','ca23a-22',
    'ca24a-11','ca24a-15','ca25a-11'],
  'RIPEAM':['dpc2011-4'],
  'Passadiço':['dpc2011-64'],
}
const corrected=new Map(Object.entries(bySubject).flatMap(([topic,ids])=>ids.map(id=>[id,topic])))

export function classify(q){
  if(procedure.has(q.id)) q.topic='Direito processual marítimo'
  if(q.id==='mb15-6') q.topic='Meio ambiente'
  if(q.id==='cpa19-2.12') q.topic='Passadiço'
  if(q.id==='mb15-49') q.topic='Radar'
  // Preserva as cotas usadas para gerar os exercícios já publicados e seus IDs.
  if(corrected.has(q.id)){
    q.seedTopic=q.topic
    q.topic=corrected.get(q.id)
  }
  return q
}

// Áreas de treino que subdividem uma mesma incidência nos cadernos antigos.
export const axis={
  'Estabilidade':'Arte naval','Correntes':'Navegação','Inglês marítimo':'Comunicações',
}
export const curriculum='NORMAM-311/DPC · anexo 2-A · revisão de abril de 2026'
export const programURL='https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2026-04/Conteudo%20Programatico%20-%20%20FINAL.pdf'
export const bibliographyURL='https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2026-04/BIBLIOGRAFIA%20-%20FINAL.pdf'
export const reserve={
  'Economia marítima':760,
  'Direito processual marítimo':540,
  'Planejamento portuário':430,
  'Fatores humanos':290,
  'Meio ambiente':280,
  'Amazônia Azul':100,
}
