# Confirmação de anexos na baixa de provisão

A baixa copia os comprovantes da provisão para o pedido e o lançamento e
confirma cada arquivo por SHA-256. O SharePoint pode listar o nome antes de
disponibilizar o conteúdo, ou perder a resposta durante a leitura. Nessas
situações, o fluxo aguarda e confirma os bytes do próprio arquivo. Uma
escrita com resposta perdida também é aceita somente quando esses bytes
conferem. As novas tentativas são de leitura. Divergências permanentes e
mudanças nos vínculos continuam interrompendo a baixa.

Para testar, use o runtime candidato com `ENERGETICA_BACKEND_TEST_ROOT` e
`PYTHONPATH` do backend. Coloque o `test_propagation.py` de
`../payroll-row-attachments/tests/` junto a `test_confirmation.py` e execute
`python -m unittest test_confirmation test_propagation`. A variável
`SETTLEMENT_ATTACHMENT_SOURCE` permite conferir isoladamente uma versão do
módulo com a mesma fixture.

Para publicar, coloque os arquivos em um estágio privado administrado por
root. Inclua o `shared-deploy.py` de produção com o SHA-256 registrado no
instalador. Rode `deploy.py --check HASH_DO_MANIFESTO` e aplique
`deploy.py --deploy HASH_DO_MANIFESTO` sob os locks de implantação e com o
gate de drenagem da ponte. O instalador confere os hashes de origem e de
destino, salva cópias de segurança e verifica a saúde de ambos os serviços.

A correção entra pelo backend compartilhado do Android, iOS e Windows/web.
