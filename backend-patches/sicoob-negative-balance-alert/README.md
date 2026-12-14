# Aviso de saldo negativo do Sicoob

O servidor consulta o saldo oficial uma vez por hora, no minuto 10.
Ele envia um e-mail somente se a consulta confirmar saldo abaixo de zero.

O assunto inclui o lançamento que fez o saldo ficar negativo e o último saldo
confirmado. O serviço usa a ordem do extrato e confere os saldos de abertura e
fechamento. Se faltar confirmação, envia o valor atual e informa que o débito ainda
não foi identificado. A rotina é somente leitura no Sicoob.

## Operação

- Execute `Publish-AlertFlow.ps1 -CallbackFile <arquivo-protegido>` com a sessão
  autorizada do Power Platform. O fluxo usa a conexão Outlook existente e fixa o
  destinatário. Trate a URL assinada como credencial.
- Instale `alert.py` em `/opt/energetica-whatsapp/sicoob-negative-balance-alert/` e
  as unidades em `/etc/systemd/system/`. Configure
  `SICOOB_ALERT_FLOW_URL` no arquivo
  `/etc/energetica-whatsapp/sicoob-negative-balance-alert.env` com acesso exclusivo
  ao root. Reutilize os leitores bancários e o ambiente Python da integração Sicoob.
- Antes de habilitar o timer, execute `alert.py --check` com o usuário
  `energetica-whatsapp` para confirmar a leitura. Confira o timer e o journal
  da unidade depois da primeira execução. Preserve o diretório de estado
  `/var/lib/energetica-sicoob-negative-balance-alert` em atualizações e evite ativar
  o timer em dois servidores ao mesmo tempo.

```sh
python -B -m unittest discover -s backend-patches/sicoob-negative-balance-alert -v
```
