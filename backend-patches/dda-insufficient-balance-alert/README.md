# Aviso de saldo insuficiente para DDAs

Quatro vezes ao dia, às 7h20, 12h20, 17h20 e 22h20 (Brasília), o serviço lê os vencimentos de hoje e amanhã (Brasília) na lista DDAS SICOOB e consulta o saldo oficial da conta corrente. Inclui boletos em aberto e agendados, excluindo aqueles pagos, recusados ou de outro pagador. O valor para pagamento tem preferência sobre o nominal quando disponível. Somente envia aviso quando há vencimentos e o total supera o saldo.

Usa o mesmo cliente SharePoint e o leitor de saldo já instalados no servidor, com um fluxo Outlook dedicado. O assunto informa a diferença e o corpo discrimina o total para cada dia. A reserva persistente por hora protege contra envios duplicados.

## Instalação

- Publique o fluxo usando `../sicoob-negative-balance-alert/Publish-AlertFlow.ps1 -DdaInsufficiency -CallbackFile <arquivo-protegido>`.
- Instale `notify.py` em `/opt/energetica-whatsapp/dda-insufficient-balance-alert/`, as unidades em `/etc/systemd/system/` e configure `SICOOB_ALERT_FLOW_URL` em `/etc/energetica-whatsapp/dda-insufficient-balance-alert.env` (root, modo 0600).
- Reutilize o módulo `alert.py` do aviso de saldo negativo, o cliente SharePoint instalado e a configuração de escopo DDA. Execute `notify.py --check` como usuário `energetica-whatsapp`, confirme os totais, habilite o timer e verifique o serviço e a entrega do e-mail.

Testes: `python -B -m unittest discover -s backend-patches/dda-insufficient-balance-alert -v`.
