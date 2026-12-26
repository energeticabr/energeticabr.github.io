// Os limites são da expansão. As séries antigas mantêm seus identificadores.
export function commercial(calc,cases){
  const e='Economia marítima',j='Direito processual marítimo'
  const book='VII.7 · Stopford, Economia marítima, 3ª ed., cap. '
  const law='VII.8 · Lei 2.180/1954, arts. '
  calc(e,'entrada-navio',book+'7 · financiamento de navios',20,(a,b,c)=>{
    const price=a*5,percent=50+b,loan=price*percent/100
    return [`Compra de um graneleiro por US$ ${price} milhões. O banco cobre ${percent}% do preço. Há ainda US$ ${c} milhões de despesas pagas com recursos próprios. Qual o desembolso inicial do comprador, em milhões de dólares, sem outras fontes?`,
      ' milhões',[price-loan+c,loan+c,price-loan,price+c],
      `O banco libera ${loan} milhões. Subtraia o empréstimo de ${price} e acrescente as despesas de ${c} milhões.`,
      ['O financiamento é a parcela do banco.','Faltou somar as despesas iniciais.','O crédito reduz o valor pago com recursos próprios.']]
  })
  calc(e,'residual',book+'6 · custos de capital',20,(a,b,c)=>{
    const price=10*a+c,years=b+5
    return [`Um armador compra um navio por ${price} milhões de u.m. e estima recebimento líquido de ${c} milhões ao desmontá-lo após ${years} anos. Com depreciação linear e valor residual constante, qual a depreciação anual em milhões?`,
      ' milhões/ano',[(price-c)/years,price/years,(price+c)/years,price-c],
      `A base depreciável é ${price} − ${c} = ${price-c} milhões. Divida por ${years} anos.`,
      ['Esse cálculo deprecia inclusive o valor residual.','O residual é deduzido da base.','Esse é o total depreciável do período.']]
  })
  calc(e,'retorno-venda',book+'5 e 8 · segunda mão e retorno',20,(a,b,c)=>{
    const price=a*10,gain=b+c
    return [`Um navio adquirido por ${price} milhões de u.m. rendeu ${b} milhões líquidos de operação em um ano e foi vendido por ${price+c} milhões líquidos. Sem dívida ou outros fluxos, qual o retorno total anual sobre o preço de compra?`,
      '%',[100*gain/price,100*b/price,100*c/price,100*gain/(price+c)],
      `A valorização de ${c} milhões soma-se ao fluxo operacional de ${b}. Divida ${gain} por ${price} e multiplique por 100.`,
      ['Faltou o ganho de capital.','Faltou o fluxo operacional.','A base é o investimento inicial.']]
  })
  calc(e,'distancia-comercio',book+'4 · comércio marítimo e demanda',20,(a,b,c)=>{
    const volume=a*2,delta=b*100
    return [`Uma usina importa ${volume} milhões de toneladas por ano. Desvia metade do volume de uma rota de ${c*1000} milhas náuticas para outra de ${c*1000+delta}. Em quantos milhões de toneladas-milha náutica cresce a demanda anual de transporte?`,
      ' milhões',[a*delta,volume*delta,a*(c*1000+delta),volume*c*1000],
      `Apenas ${a} milhões de toneladas mudam de rota e percorrem ${delta} milhas adicionais. Multiplique os dois valores.`,
      ['Só metade da carga muda.','Essa é a demanda total da parcela desviada na nova rota.','Esse era o trabalho total antes do desvio.']]
  })
  cases(j,'tm-competencia',law+'13, 18, 22, 24 e 42','A quem cabe cada ato na sequência dos três expedientes?',`
No julgamento, determinar as causas de um acidente de navegação|Tribunal Marítimo|o art. 13 atribui ao Tribunal a definição das causas e circunstâncias
Dirigir um processo que lhe foi distribuído e proferir despachos interlocutórios|Juiz do Tribunal|o art. 24, a, atribui a direção do feito ao juiz responsável
Receber vista para opinar pelo arquivamento do inquérito em parecer fundamentado|Procuradoria|o art. 42, b, prevê a promoção de arquivamento
Após distribuição e autuação do inquérito, dar vista à Procuradoria|Relator designado|o art. 42 indica quem encaminha os autos
Reexaminar judicialmente matéria técnica decidida pelo Tribunal Marítimo|Poder Judiciário|o art. 18 admite reexame judicial apesar do valor probatório da decisão técnica
Substituir o presidente do Tribunal em seus impedimentos|Vice-presidente|o art. 22, parágrafo único, prevê a substituição
Decidir, na presidência, sobre a averbação de hipoteca naval|Presidente do Tribunal|o art. 22, g, inclui deferir ou denegar a averbação de ônus reais`,30)
  cases(j,'tm-destino',law+'13, 18, 22, 24 e 42','Na análise dos autos e dos assentamentos marítimos, identifique a providência específica em cada caso.',`
A Procuradoria conclui que o Tribunal carece de competência e pede envio ao órgão competente|Remessa a quem de direito|o art. 42, c, prevê essa destinação por incompetência
A Procuradoria busca encerrar o inquérito por parecer fundamentado|Pedido de arquivamento|o art. 42, b, exige fundamentação para o pedido
A parte já ofereceu representação e a Procuradoria deve se manifestar sobre ela|Pronunciamento sobre representação|o art. 42, a, distingue a manifestação da apresentação inicial
A Procuradoria pretende formular a acusação nos autos do inquérito|Oferta de representação|o art. 42, a, contempla essa iniciativa
O interessado pretende lançar no assentamento do navio uma garantia hipotecária|Averbação de ônus real|o art. 22, g, distingue a hipoteca da titularidade
É necessário assentar a titularidade da embarcação no Tribunal|Registro da propriedade marítima|o art. 13 prevê o cadastro da propriedade da embarcação
O próprio juiz dirige a tomada de depoimentos, atuando como interrogante|Presidência da instrução|o art. 24, b, atribui ao juiz a condução desses atos`,30)
}
