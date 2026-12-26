import { format as f } from './banco.js'

export function rules(calc,cases){
  const r='RIPEAM',c='Comunicações',b='Balizamento'
  const rules='IV.5 · RIPEAM-72 · '
  const source='VI.1 · IMO A.918(22), SMCP · '
  cases(r,'ripeam-acoes',rules+'regras 4 a 19','Analise cada cena separadamente. Qual é a regra de condução diretamente acionada pela circunstância destacada?',`
O oficial precisa determinar a situação e o risco por vista, ouvido e meios adequados disponíveis|R5 · vigilância|a avaliação deve ser contínua e usar os recursos adequados
Avaliam-se densidade do tráfego, visibilidade e possibilidade de parar ao escolher a velocidade|R6 · velocidade segura|é preciso dispor de espaço e tempo para ação eficaz
A marcação de uma embarcação que se aproxima permanece praticamente constante e ainda há dúvida sobre o risco|R7 · risco de abalroamento|na dúvida se considera existente o risco
O timoneiro propõe uma série de pequenos desvios que o outro navio mal perceberia|R8 · ação para evitar abalroamento|uma ação positiva, tempestiva e perceptível evita ambiguidade
Em canal estreito avalia-se o dever de se manter próximo do limite de boreste tanto quanto seguro e praticável|R9 · canal estreito|a regra é específica da navegação em canal estreito ou via de acesso
Em esquema de separação da IMO, o navio precisa cruzar uma via de tráfego|R10 · esquema de separação|a proa deve formar ângulo tão próximo de reto quanto possível com o fluxo quando for obrigado a cruzar
Dois veleiros à vista recebem vento por bordos diferentes, com risco e sem ultrapassagem|R12 · vela|o que recebe o vento por bombordo se mantém afastado
A embarcação mais rápida alcança a outra vindo do setor em que de noite veria só o farol de alcançado|R13 · ultrapassagem|o alcançador mantém-se afastado até passar e ficar safo
Dois navios de propulsão mecânica à vista em rumos opostos com risco, vendo ambos os bordos um do outro|R14 · roda a roda|ambos alteram para boreste para passar por bombordo
Dois navios de propulsão mecânica à vista se cruzam com risco e um avista o outro por boreste, sem ultrapassagem|R15 · rumos cruzados|quem vê o outro por boreste tem o dever de ceder
Já se sabe quem deve ceder. A pergunta é sobre agir cedo e de forma substancial para manter-se bem safo|R16 · ação de quem manobra|é o dever de quem se deve manter afastado
Discute-se a conduta do navio que inicialmente tem de manter rumo e velocidade frente à omissão alheia|R17 · ação de quem mantém|a regra distingue quando se pode e quando se deve agir
Sem ultrapassagem, canal ou separação de tráfego, um navio a motor avista outro sem governo e se examinam as responsabilidades por categoria|R18 · responsabilidades entre embarcações|a condição operacional do outro navio determina a relação
Em nevoeiro, o outro navio só foi detectado por radar e não há contato visual|R19 · visibilidade restrita|não se aplicam automaticamente as regras de encontro à vista
Circunstâncias especiais tornam indispensável afastar-se das regras para evitar perigo imediato|R2 · responsabilidade|a exceção pressupõe necessidade concreta para evitar perigo imediato
É necessário verificar se o regulamento alcança embarcações em águas ligadas ao alto-mar navegáveis por navios de mar|R1 · aplicação|delimita o campo de incidência do regulamento
Determinar se uma operação com rede restringe a capacidade de manobra a ponto de caracterizar pesca|R3 · definições|o tipo de aparelho e sua influência na manobra integram a definição
Estabelecer quando se aplicam as regras da seção de embarcações à vista, em vez de apenas contato instrumental|R11 · âmbito da seção II|a condição exigida é avistamento visual`)
  cases(r,'ripeam-luzes',rules+'regras 20 a 31 · luzes e marcas','Identifique a condição assinalada em cada observação. Luzes de todo o horizonte em sequência vertical de cima para baixo. Considere os sinais especiais, omitidas as demais luzes aplicáveis.',`
Duas encarnadas, sem as luzes de fundeio e sem uma terceira luz entre elas, em navio à deriva que perdeu o governo|sem governo|a regra 27 usa um par encarnado
Encarnada, branca e encarnada para a unidade que executa operação submarina restritiva|manobra restrita|a operação limita a capacidade de se afastar
Três encarnadas em linha vertical sobre navio a motor em canal cuja profundidade limita severamente o desvio|restrição pelo calado|a identificação adicional está na regra 28
Verde sobre branca em pesqueiro arrastando a rede|pesca de arrasto|a cor superior verde distingue o arrasto
Encarnada sobre branca no pesqueiro com aparelho que restringe a manobra sem arrastar|outra pesca|a regra 26 usa encarnado em cima nessa modalidade
Duas luzes brancas de mastro na mesma vertical no lugar de uma, com luz amarela de reboque sobre a de alcançado|reboque a ré até 200 m|a dupla vertical combina-se com a luz amarela pela popa
Três luzes brancas de mastro na mesma vertical e luz de reboque sobre a de alcançado|reboque a ré acima de 200 m|o comprimento se mede da popa do rebocador ao extremo de ré do reboque
Duas luzes brancas de fundeio, sendo a de vante mais alta, em navio de 90 m sem luzes especiais|fundeado|uma luz fica na parte de vante e a outra perto da popa
Par encarnado vertical junto das luzes de fundeio de um cargueiro de 90 m|encalhado|a regra 30 acrescenta as luzes de impedimento à condição de encalhe
Três verdes, uma próxima do topo do mastro de vante e as outras nas extremidades da verga|remoção de minas|a distribuição não é uma coluna de três verdes
No topo do mastro de um veleiro em navegação, encarnada sobre verde como par opcional|vela|é o conjunto opcional da regra 25 e não acompanha a lanterna combinada de topo
Um cone de vértice para baixo mostrado à vante por barco que também mantém velas içadas|vela com máquina em uso|o cone assinala que há propulsão mecânica
Uma esfera preta à vante em posição bem visível, como única marca diurna de um cargueiro parado no ferro|fundeio diurno|a regra 30 prescreve uma esfera
Três esferas pretas na mesma vertical no navio apoiado no fundo|encalhe diurno|a marca de encalhe consiste em três esferas
Dois losangos do lado de uma draga em que há passagem livre|lado de passagem|a regra 27 marca o lado desimpedido com losangos ou verdes
Duas esferas do lado de uma draga onde há obstrução|lado obstruído|as marcas do lado bloqueado correspondem às duas luzes encarnadas
Um losango no rebocado comum claramente visível cujo conjunto supera 200 m|marca de reboque longo|a extensão superior a duzentos metros requer o losango
Bandeira A rígida do CIS, visível no horizonte, em pequena unidade de mergulho sem espaço para a sinalização completa|operações de mergulho|a regra 27 contempla o arranjo alternativo`)
  cases(r,'ripeam-som',rules+'regras 32 a 35 · sinais sonoros','Embarcações de 120 m, salvo indicação. Para manobras e intenções considere contato visual. Para o nevoeiro, sinais periódicos. C = curto, L = longo. Qual sequência se aplica a cada relato?',`
Navio de propulsão mecânica manobra alterando o rumo para boreste à vista|C|a regra 34 usa um apito curto para boreste
O navio a motor indica que altera o rumo para bombordo|CC|são dois apitos curtos
O propulsor é operado para trás, embora ainda exista seguimento avante|CCC|o sinal é de propulsão e não de deslocamento efetivo
Um navio se aproxima de curva de canal onde obstáculo esconde outro navio|L|o navio que ouve do outro lado responde igualmente com um longo
Em canal estreito o alcançador pretende passar pelo boreste do alcançado, que precisa cooperar|LLC|a intenção de ultrapassar é indicada antes da manobra
Em canal estreito é necessário indicar intenção de passar pelo bombordo do alcançado que precisa cooperar|LLCC|a regra 34, c, prevê dois longos e dois curtos
O alcançado concorda com ultrapassagem na situação da regra 9, e|LCLC|o acordo é indicado por quatro apitos alternados
Embarcações se aproximam à vista e uma duvida que a outra faça manobra suficiente|pelo menos cinco C rápidos|o sinal de dúvida tem frequência rápida
Em nevoeiro, navio a motor comum em viagem, parado sem seguimento na água|LL com intervalo de cerca de 2 s|a regra 35 distingue estar em viagem de ter seguimento
Em visibilidade restrita um rebocador a motor está rebocando efetivamente|LCC|a embarcação que reboca segue o grupo especial da regra 35
Em nevoeiro a última unidade tripulada do reboque indica sua condição após o sinal do rebocador|LCCC|o último rebocado tripulado usa um longo seguido de três curtos
Em nevoeiro, navio de 120 m fundeado em rotina, sem sinal facultativo de advertência|sino rápido e depois gongo|a partir de cem metros há sinal adicional a ré
Em nevoeiro, navio de 120 m encalhado, identifique a modificação do sinal do sino|três pancadas antes e três depois|as pancadas distintas delimitam o toque rápido
O navio fundeado quer dar o aviso facultativo no apito de sua posição e da possibilidade de abalroamento|CLC|é o suplemento da regra 35 para embarcação fundeada
Em visibilidade restrita, a lancha em serviço de praticagem quer acrescentar o sinal facultativo de identificação|CCCC|a identificação se soma ao sinal aplicável à condição de movimento`)
  calc(r,'setor','IV.5 · RIPEAM · regras 13 e 21',135,(a,b,c)=>[
    `Com proa ${12*a}°, uma embarcação mostra a luz de boreste sem obstrução. Qual a marcação verdadeira do limite mais a ré desse setor ideal? Normalize em 0° a menos de 360°.`,'°',
    [112.5,90,135,22.5].map(d=>(12*a+d)%360),'A luz lateral vai da proa até 22,5° para ré do través: some 112,5° à proa e reduza ao círculo.',
    ['Encerra o setor no través.','135° é a abertura total da luz de alcançado.','É apenas o complemento a partir do través.']])
  calc(r,'alcance-regra',rules+'regras 13 e 21',130,(a,b,c)=>[
    `A proa verdadeira do observado é ${a*18}°. A partir dele o seu navio é visto na marcação verdadeira ${(18*a+b*3+115)%360}°. Quantos graus para além do limite de 22,5° a ré do través está sua direção, no setor de alcançamento?`,'°',
    [2.5+3*b,25+3*b,115+3*b,67.5-2.5-3*b],`Normalize a diferença entre marcação e proa e subtraia 112,5°. A determinação geométrica não dispensa verificar se há ultrapassagem efetiva.\n2,5 + ${f(3*b)}`,
    ['Contou desde o través.','Contou desde a proa.','Mediu até a popa e não desde o limite do setor.']])
  cases(b,'balizas','IV.9 · NORMAM-601/DHN · IALA R1001 Região B','Um navegante segue o sentido convencional do balizamento na Região B. Classifique na ordem os sinais descritos; para as cardinais, indique a designação que dá o lado de águas seguras.',`
Dois cones pretos apontam para cima e a parte superior da boia é preta sobre amarelo|cardinal norte|as duas pontas apontam para o norte
Faixa preta central entre duas amarelas e dois cones com vértices unidos|cardinal oeste|as pontas se encontram no centro da marca
Duas faixas pretas com amarelo no meio e cones unidos pelas bases|cardinal leste|as pontas externas indicam a disposição preta dos extremos
Amarelo sobre preto e dois cones com pontas para baixo|cardinal sul|as pontas apontam para sul e o preto está abaixo
Torre preta com faixa horizontal encarnada e duas esferas pretas|perigo isolado|o obstáculo está sobre a marca ou perto dela com águas navegáveis em torno
Faixas verticais encarnadas e brancas com esfera encarnada|águas seguras|é uma marca axial ou de aproximação com água navegável ao redor
Corpo amarelo e marca de tope em X amarelo|especial|o fim particular é dado pela documentação náutica
Faixas verticais azuis e amarelas com iluminação alternada nessas cores|naufrágio de emergência|é uma indicação temporária para novo naufrágio
Cilindro verde sem faixa horizontal contrastante no bordo do canal|lateral de bombordo|na região B o verde fica a bombordo no sentido convencional
Cone encarnado sem faixa contrastante no bordo do canal|lateral de boreste|a forma cônica corresponde a boreste nesse sistema
Corpo verde com uma faixa larga encarnada e luz verde em grupos de dois mais um|canal preferencial a boreste|a marca modificada de bombordo deixa o canal preferencial à direita
Corpo encarnado com faixa larga verde e luz encarnada em grupos de dois mais um|canal preferencial a bombordo|a marca modificada de boreste indica o ramo principal à esquerda
Duas estruturas na costa em alturas distintas definem uma direção quando vistas em linha|alinhamento|a coincidência visual dá uma linha de posição
Auxílio que recebe um pulso radar e responde com identificação codificada na tela|racon|a resposta característica é produzida na interrogação radar`)
  cases(c,'smcp-vhf',source+'General · marcadores de mensagem','Qual expressão da comunicação marítima em inglês corresponde, na ordem, aos três trechos do intercâmbio?',`
O VTS comunica dado factual sem exigir ação|INFORMATION|a mensagem apenas fornece dados
O emissor alerta sobre um perigo cuja concretização é possível|WARNING|chama a atenção para o risco
O operador habilitado e com autoridade manda que o destinatário execute uma medida obrigatória|INSTRUCTION|o marcador assinala uma determinação
O interlocutor oferece uma recomendação sem caráter obrigatório|ADVICE|a decisão permanece com o destinatário
O prático pergunta o calado e espera dado em retorno|QUESTION|o emissor sinaliza que procura informação
O comandante fornece o dado solicitado em resposta à pergunta|ANSWER|o marcador identifica a resposta a uma pergunta anterior
A lancha comunica o que pretende fazer na sequência|INTENTION|anuncia a ação que o próprio emissor planeja
O comandante pede que uma segunda lancha seja enviada|REQUEST|pede uma ação a outra estação
O oficial quer a repetição de mensagem que não compreendeu|Say again|pede-se que o emissor transmita outra vez
A estação anuncia que vai retificar o trecho transmitido com erro|Correction|introduz a substituição da informação errada
O operador anuncia que ele mesmo transmitirá novamente o trecho|I say again|não pede que a outra estação repita
O emissor quer que o receptor devolva o conteúdo essencial para confirmação|Read back|a repetição serve à verificação do entendimento
A embarcação transmite o sinal de perigo grave e iminente, requerendo assistência imediata|MAYDAY|é socorro e tem precedência
Uma estação precisa comunicar urgência relativa à segurança de uma pessoa, sem configurar socorro|PAN PAN|é a categoria de urgência
Anúncio radiotelefônico de aviso de segurança da navegação ou meteorológico|SÉCURITÉ|é o sinal de segurança
O emissor informa que não está pronto para receber, mas espera sê-lo em dois minutos|Stand by two minutes|indica aguardar pelo tempo estimado`)
  cases(c,'cis','VI.3 · Código Internacional de Sinais · sinais de uma letra, uso geral','Fora de significados locais ou especiais, sem complementos numéricos, indique a sequência de bandeiras de uma letra que transmite os três avisos.',`
Tenho mergulhador na água; mantenha distância e passe devagar|A · Alfa|protege a atividade subaquática
Estou embarcando, desembarcando ou transportando carga perigosa|B · Bravo|informa a presença ou movimentação da carga perigosa
Minha resposta é afirmativa|C · Charlie|significa sim ou concordância
Mantenha-se afastado porque manobro com dificuldade|D · Delta|avisa sobre a dificuldade de manobra
Estou alterando meu rumo para boreste|E · Echo|a mudança é para o lado direito
Estou avariado e desejo comunicar-me consigo|F · Foxtrot|associa a avaria à necessidade de comunicação
Sou cargueiro entrando no porto e necessito de prático|G · Golf|é o pedido de assistência de praticagem no caso mercante
Já tenho prático a bordo|H · Hotel|informa a presença do prático
Estou alterando meu rumo para bombordo|I · India|a mudança é para o lado esquerdo
Desejo comunicar-me com sua estação, sem indicar avaria|K · Kilo|é uma solicitação de contato
Pare imediatamente seu navio|L · Lima|exige interrupção imediata
Estou parado e sem seguimento na água|M · Mike|indica que o navio está parado
Minha resposta é negativa|N · November|é a negativa simples do código
Homem ao mar|O · Oscar|indica pessoa caída na água
Minha embarcação está sã e peço livre prática sanitária|Q · Quebec|o pedido é sanitário e não de praticagem
Minhas máquinas estão operando para trás|S · Sierra|o sinal descreve a máquina e não necessariamente o deslocamento
Você está correndo perigo|U · Uniform|a advertência se dirige ao destinatário
Necessito de assistência médica|W · Whiskey|o auxílio é especificamente médico
Minha âncora está garrando|Y · Yankee|o ferro não mantém a posição
Meu navio mercante necessita de um rebocador|Z · Zulu|é o pedido de reboque no uso geral`)
  cases(c,'radio','VI.2 e 4 · GMDSS e radiocomunicações · SOLAS IV','Na inspeção do equipamento rádio, identifique cada função ou recurso de bordo.',`
Alerta digital seletivo em VHF no canal reservado para DSC|canal 70|destina-se à chamada seletiva digital sem voz
Fonia VHF para socorro e chamada no canal de frequência 156,8 MHz|canal 16|é canal de voz e não o canal digital
Fonia internacional VHF reservada primariamente à segurança de navegação entre passadiços em 156,65 MHz|canal 13|a comunicação ponte a ponte tem prioridade nessa finalidade
Radiobaliza de emergência que transmite alerta via satélite em 406 MHz|EPIRB|seu alerta integra o sistema Cospas-Sarsat
Equipamento que responde ao radar de 9 GHz com marcas características para localização|radar SART|a interrogação de banda X desencadeia a resposta
Dispositivo de localização de resgate que emprega mensagens de identificação automática em VHF|AIS-SART|a identificação aparece por meio do enlace AIS
Publicação automática costeira de avisos por telegrafia de impressão direta internacional em 518 kHz|NAVTEX|a frequência internacional é destinada às transmissões em inglês
Região de cobertura de pelo menos uma estação costeira VHF com alerta DSC contínuo, conforme delimitação do governo|área A1|o alcance decorre da cobertura declarada
Fora de A1, região de pelo menos uma estação costeira MF com alerta DSC contínuo|área A2|o critério é a cobertura em ondas médias fora da primeira área
Fora de A1 e A2, região atendida pelo serviço móvel por satélite reconhecido suportado a bordo com alertas contínuos|área A3|a definição atual depende do serviço reconhecido equipado
Área fora das três primeiras áreas marítimas do GMDSS|área A4|é a área residual
Identidade numérica de nove dígitos de uma estação marítima para chamadas digitais|MMSI|identifica a estação no serviço móvel marítimo
Emissão em frequência média de chamada seletiva digital de socorro em 2187,5 kHz|DSC em MF|não é a frequência de fonia de 2182 kHz
Reflexão ou refração ionosférica útil em enlaces de longa distância na faixa de 3 a 30 MHz|HF|as ondas curtas permitem comunicações além do horizonte`)
}
