# Desativação das transferências Pix

O comando `python3 retire.py --check --live-base SHA256 --mirror-base SHA256`
valida os SHA-256 independentes dos dois arquivos `channel_bridge.py`.
Execute sem `--check` para desativar as ações antigas com HTTP 410 e retirar
a configuração de acesso, a credencial exclusiva de Pix e os executores.
O diretório de backup fica restrito a root. O diário de ordens permanece
disponível para auditoria, e o agendamento DDA continua com sua própria
credencial.

A revogação bancária é feita no Portal Developers do Sicoob, na aplicação
cujo Client ID coincide com o da credencial retirada. Confira a aplicação
de agendamento de boletos separadamente antes de revogar a autorização.
