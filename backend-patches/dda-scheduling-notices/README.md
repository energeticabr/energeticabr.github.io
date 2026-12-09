# Aviso de confirmação de agendamento DDA

O serviço `energetica-dda-scheduling-notices` observa o diário SQLite de
ordens da rota de agendamento do Energético. O gatilho registra o evento
na transação que confirma o agendamento. A captura começa na instalação do
serviço e vale para confirmações imediatas e posteriores da mesma API.

O timer transfere os eventos para a fila do gateway WhatsApp a cada minuto.
O grupo vem da configuração existente de `NOVO DDA`. O registro de entrega
na base do gateway impede novo enfileiramento da mesma ordem mesmo que o
serviço seja interrompido antes de limpar a fila de origem. O aviso de
liquidação segue independente.

Na VPS, instale `notify.py` em `/opt/energetica-whatsapp/dda-scheduling-notices`
e as duas unidades em `/etc/systemd/system`. Valide as unidades com
`systemd-analyze verify` e execute `systemctl daemon-reload`. Inicie o serviço
uma vez para instalar o gatilho e habilite o timer com `systemctl enable --now
energetica-dda-scheduling-notices.timer`.

Como `energetica-whatsapp`, use `notify.py --check` para consultar a captura,
os eventos pendentes, a fila e os recibos do gateway. `unconfirmed` indica
uma ordem enfileirada sem entrada ativa na fila ou recibo de envio.
