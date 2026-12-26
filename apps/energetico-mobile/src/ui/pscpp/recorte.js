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
export function classify(q){
  if(procedure.has(q.id)) q.topic='Direito processual marítimo'
  if(q.id==='mb15-6') q.topic='Meio ambiente'
  if(q.id==='cpa19-2.12') q.topic='Passadiço'
  if(q.id==='mb15-49') q.topic='Radar'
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
