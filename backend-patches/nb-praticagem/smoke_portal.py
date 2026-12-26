"""Exercita o despachante em memória; o Graph e a OpenAI são substituídos apenas no teste."""
import os
import sys
import io
import json
from unittest.mock import patch
sys.path.insert(0, "/opt/energetica-whatsapp")
import nb_praticagem_chat as tutor
from test_bridge import BridgeHandler, PortalMicrosoftAuthenticator

body=dict(action=tutor.ACTION,question="Como resolver?",order=[2,1,3,0],selected=1,item="0",turns=[])
actor="aluno@example.org"
class Fake(BridgeHandler):
    portal_origins={"capacitor://localhost"}
    max_body_bytes=46000
    portal_authenticator=PortalMicrosoftAuthenticator(
        allowed_emails={actor},allowed_domains={"example.org"},
        request_json=lambda *args: {"id":"teste", "userPrincipalName":actor, "mail":actor, "userType":"Member"})
    def __init__(self, client=tutor.APP, question=body, auth=True):
        self.path="/portal/chat"
        data=json.dumps(question).encode("utf8")
        self.headers={"Content-Length":str(len(data)),"Origin":"capacitor://localhost"}
        if client:self.headers["X-Portal-App"]=client
        if auth:self.headers["Authorization"]="Bearer placeholder"
        self.rfile = io.BytesIO(data)
    def _send_json(self, status, payload, **kwargs):
        return status,payload
    def _portal_identity(self):
        return super()._portal_identity()


with patch.object(tutor, "ask_openai", return_value="simulado") as mock:
    # Força uma implementação local sem abrir sockets nem enviar credenciais.
    real=tutor.handle_portal
    def run(identity, user_body, permitted):
        return real(identity,user_body,permitted,complete=mock)
    with patch.object(tutor,"handle_portal",run):
        assert Fake().do_POST()==(200,{"answer":"simulado"})
        assert Fake(client=None).do_POST()[0]==403
        assert Fake(auth=False).do_POST()[0]==401
        assert Fake(question={**body,"item":"invalid-id"}).do_POST()[0]==404
        assert mock.call_count==1
print("Portal OK: resposta única, sessão, aplicativo e item conferidos")
