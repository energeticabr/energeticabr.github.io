import json
import unittest
from pathlib import Path
from unittest.mock import patch
from io import BytesIO
from urllib.error import HTTPError
import nb_praticagem_chat as api
from integrar import patch as install_hook

STUDENT = "aluno@example.com"
VALID = {"oid":"ms-user", "portalApp":api.APP, "email":STUDENT}
ASK = {"action":api.ACTION, "item":"0", "selected":None, "order":[2,0,3,1], "question":"Dê uma pista.", "turns":[]}


class TutorTests(unittest.TestCase):
    def test_bz_screen(self):
        body = {**ASK, "item":"bz.caderno.01.12", "selected":1, "order":[1,2,0],
                "screen":{"prompt":"Qual opção?", "source":"BZ", "options":["um","dois","três"],
                          "note":"Comentário", "reasons":["x","y","z"], "pending":False}}
        entry = api.validate(body)
        context = json.loads(api.make_input(entry, body)["input"][0]["content"][0]["text"])
        self.assertEqual(context["curso"], "Praticagem")
        self.assertEqual(context["marcada"], "B")
        self.assertEqual(context["gabarito_de_estudo"], "C")
        with self.assertRaises(ValueError):
            api.validate({**body, "item":"bz.caderno.invalido"})

    def setUp(self):
        self.entries = {
            "0":{"title":"5 nós por 15 minutos", "topic":"Navegação","source":"Miguens",
                 "options":[["1,25","cinco vezes um quarto"],["2,5","dobro"],["0,62","metade"],["75","minutos"]]},
            "dpc2011-55":{"title":"Ano 2011", "topic":"RIPEAM", "source":"Regra 28", "scan":"exam.webp",
                          "options":[[c,""]for c in "EABCD"], "order":[1,2,3,4,0],
                          "comment":"Três luzes encarnadas."}
        }
        self.calls = []
        self.patches=[patch.object(api,'bank',return_value=self.entries),patch.object(api,'LIMITS',api.Limits())]
        for obj in self.patches:
            obj.start()
            self.addCleanup(obj.stop)

    def process(self,identity=VALID,body=ASK):
        return api.handle_portal(identity,body,{STUDENT},complete=lambda payload:self.calls.append(payload) or "Resposta")

    def test_access_and_validation_before_charging(self):
        for who in [{}, {**VALID,"portalApp":""}, {**VALID,"oid":""},{**VALID,"email":"other@example.com"}]:
            self.assertEqual(self.process(identity=who)[0],403)
        for diff in [{"order":[0,0,2,3]}, {"order":[False,1,2,3]}, {"selected":4},
                     {"item":"../etc"}, {"item":1},{"image_url":"https://example.com"},
                     {"question":" "},{"question":"a"*1201},{"turns":[{}]},{"turns":['x']*3},
                     {"order":[0,1,2,3,4],"item":"dpc2011-55"}]:
            self.assertIn(self.process(body={**ASK,**diff})[0],[400,404])
        self.assertFalse(self.calls)

    def test_mestre_amador(self):
        self.entries["ma.bearing4"] = {**self.entries["0"], "course": "Mestre Amador",
                                       "title": "Proa 80°, 35° a bombordo"}
        self.assertEqual(self.process(body={**ASK, "item": "ma.bearing4", "selected": 2})[0], 200)
        data = json.loads(self.calls[0]["input"][0]["content"][0]["text"])
        self.assertEqual((data["curso"], data["marcada"], data["gabarito_de_estudo"]), ("Mestre Amador", "C", "B"))
        self.assertIn("bombordo", data["enunciado"])

    def test_displayed_choice_and_image_request(self):
        screen = dict(prompt="O tempo", options=["a","b","c","irá piorar","e"],
                      source="Simulado 3", note="", reasons=[], pending=False)
        body = {**ASK, "item":"ma.curso.3.7", "order":[1,2,3,0,4], "selected":1,
                "screen":screen, "question":"Formule um imagem para eu entender"}
        entry = api.validate(body)
        payload = api.make_input(entry,body)
        context = json.loads(payload["input"][0]["content"][0]["text"])
        self.assertEqual(context["marcada"], "B")
        self.assertEqual(context["gabarito_de_estudo"], "D")
        self.assertEqual(context["alternativas_na_tela"]["D"], "irá piorar")
        self.assertEqual(payload["text"]["format"]["type"], "json_schema")
        with self.assertRaises(ValueError):
            api.validate({**body,"screen":{**screen,"options":["a"]}})

    def test_private_paper_has_no_text_or_options(self):
        body = {**ASK, "item": "ma.curso.1.40", "order": [1, 2, 0, 3, 4], "selected": 4}
        self.assertEqual(self.process(body=body)[0], 200)
        data = json.loads(self.calls[0]["input"][0]["content"][0]["text"])
        self.assertEqual((data["simulado"], data["questao"], data["marcada"], data["gabarito_de_estudo"]), ("1", "40", "E", "C"))
        self.assertNotIn("alternativas_na_tela", data)
        for changes in [{"item":"ma.curso.4.1"}, {"item":"ma.curso.1.41"}, {"item":"ma.curso.1.0"},
                        {"order":[0,1,2,3]}, {"prompt":"privado"}]:
            self.assertIn(self.process(body={**body,**changes})[0], [400,404])
        self.assertEqual(len(self.calls), 1)

    def test_fixed_scope_and_order(self):
        self.assertEqual(self.process(body={**ASK,"selected":3}),(200,{"answer":"Resposta"}))
        call=self.calls[0]
        self.assertFalse(call["store"])
        self.assertNotIn("tools",call)
        self.assertNotIn("previous_response_id",call)
        data=json.loads(call["input"][0]["content"][0]["text"])
        self.assertEqual(data["marcada"],"D")
        self.assertEqual(data["gabarito_de_estudo"],"B")
        self.assertEqual(data["alternativas_na_tela"]["D"],"2,5")
        self.assertNotIn(STUDENT,json.dumps(call))

    def test_scan_and_context(self):
        with patch.object(Path,"read_bytes",return_value=b"webp") as get:
            status,_=self.process(body={**ASK,"item":"dpc2011-55","order":[1,2,3,4,0],
                                       "turns":[{"question":"Sinais?","answer":"Encarnadas"}]})
        self.assertEqual(status,200)
        get.assert_called_once()
        content=self.calls[0]["input"][0]["content"]
        self.assertEqual(content[1]["type"],"input_image")
        self.assertTrue(content[1]["image_url"].startswith("data:image/webp;base64,"))
        self.assertIn("Encarnadas",content[0]["text"])

    def test_limits(self):
        for _ in range(10):
            self.assertEqual(self.process()[0],200)
        self.assertEqual(self.process()[0],429)
        self.assertEqual(len(self.calls),10)

    def test_provider_failure_never_leaks_details(self):
        for error,code in [(HTTPError("url",429,"segredo",{},BytesIO()),429),(TimeoutError("segredo"),503)]:
            def fail(_):
                raise error
            status,body=api.handle_portal(VALID,ASK,{STUDENT},complete=fail)
            self.assertEqual(status,code)
            self.assertNotIn("segredo",str(body))
            self.assertEqual(api.LIMITS.active,0)

    def test_output_and_no_redirects(self):
        result={"status":"completed","output":[{"type":"reasoning","text":"ignorado"},
            {"type":"message","role":"assistant","content":[{"type":"output_text","text":"Resposta de teste."}]}]}
        with patch.object(api.KEY_FILE.__class__,"read_text",return_value="apenas-teste"),patch.object(api,'build_opener') as opener:
            client=opener.return_value.open
            client.return_value.__enter__.return_value=BytesIO(json.dumps(result).encode())
            self.assertEqual(api.ask_openai({}),"Resposta de teste.")
            self.assertEqual(client.call_count,1)
            self.assertEqual(client.call_args.args[0].full_url,"https://api.openai.com/v1/responses")

    def test_register_once_no_unauthenticated_route(self):
        source = '''    def do_POST(self):
        if path == "/portal/chat":
                identity = self._portal_identity()
                body = json.loads(data)
                action = str(body.get("action") or "").strip().casefold()
                # diary_evidence_pending
'''
        self.assertEqual(install_hook(install_hook(source)),install_hook(source))
        self.assertRaises(ValueError,install_hook,source.replace("self._portal_identity()","None"))


if __name__=="__main__":
    unittest.main()
