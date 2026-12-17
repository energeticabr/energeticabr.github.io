# Reconexão com a VM e autenticação Microsoft

Em caso de falha transitória na consulta de identidade ao Microsoft Graph,
`/portal/chat` retorna HTTP 503 antes de processar a operação. O cliente
já sabe repetir a consulta de retomada com esse status. A autenticação
contínua continua obrigatória e um token rejeitado continua retornando
HTTP 401 para renovação. Falhas de validação do formulário continuam
retornando o erro original.

Na Locaweb, o serviço WARP das câmeras chegou a reescrever o DNS do host
com endereços disponíveis apenas no namespace da câmera. O drop-in
`30-isolate-warp-dns.conf` aciona `start-with-private-etc.sh`, que monta um
`/etc` privado e gravável para o WARP. O daemon pode substituir o arquivo de
resolução dentro do namespace sem sobrescrever o DNS do host. O perfil de rede do host continua sob controle
do NetworkManager.

## Validação

Gere o candidato com `patch_backend.py ORIGEM DESTINO`. Execute
`python -m unittest test_portal_graph` com
`ENERGETICA_BACKEND_TEST_ROOT` apontando para o runtime privado e
`BRIDGE_SOURCE` apontando para o candidato. O teste chama o handler real
com respostas simuladas da Microsoft e verifica que nenhuma operação do
chat começa quando a autenticação falha.

Na VM, confirme os hashes do manifesto sob a trava de implantação da ponte,
drene conexões em andamento, salve as duas origens e valide a saúde após a
troca. Para o drop-in, confirme que o processo WARP tem um `/etc` do tipo overlay,
que a substituição do DNS no host preserva o arquivo privado e que o túnel
volta a responder com `warp=on` após reiniciar.
