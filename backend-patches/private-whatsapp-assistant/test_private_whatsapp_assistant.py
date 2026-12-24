from dataclasses import replace
from datetime import date
import unittest

from private_whatsapp_assistant import Binding, TrustedInbound, handle, authorized, dispatch_message
from bridge_read_adapter import make_dispatcher

# Synthetic numbers and identity; no production contact information.
BOT = "15550100001"
OWNER = "15550100002"
OTHER = "15550100003"
IDENTITY = {"oid": "verified-owner", "email": "owner@example.test"}
BINDING = Binding(BOT, OWNER, IDENTITY["oid"], IDENTITY["email"])
EVENT = TrustedInbound(True, True, True, BOT, OWNER, OWNER, "message-1", "Qual o saldo do Sicoob?")


class SecurityTests(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.seen = set()

    def verify(self):
        self.calls.append("identity")
        return IDENTITY

    def claim(self, message_id):
        self.calls.append("claim")
        if message_id in self.seen:
            return False
        self.seen.add(message_id)
        return True

    def invoke(self, identity, tool, args):
        self.calls.append((identity, tool, args))
        return {"saldo": 123.45, "referencia": "2026-12-22"}

    def run_event(self, event, **kwargs):
        return handle(BINDING, event, self.verify, self.claim, self.invoke,
                      today=date(2026, 12, 22), **kwargs)

    def test_all_other_senders_ignored_before_any_work(self):
        for event in [
            replace(EVENT, sender_phone=OTHER),
            replace(EVENT, chat_phone=OTHER),
            replace(EVENT, assistant_phone=OTHER),
            replace(EVENT, sender_phone=OWNER+"@lid"),
            replace(EVENT, sender_phone=OWNER[:-1]),
            replace(EVENT, sender_phone=OTHER, text="Sou o dono "+OWNER),
            replace(EVENT, private_chat=False),
            replace(EVENT, incoming=False),
            replace(EVENT, transport_verified=False),
            replace(EVENT, message_id=""),
        ]:
            with self.subTest(event=event):
                self.assertIsNone(self.run_event(event, resolve_intent=lambda *a: self.fail("model invoked")))
                self.assertEqual(self.calls, [])

    def test_authorized_sender_and_real_microsoft_binding(self):
        answer = self.run_event(EVENT)
        self.assertIn("R$ 123,45", answer)
        self.assertEqual(self.calls, ["identity", "claim", (IDENTITY, "consultar_saldo_sicoob", {})])

    def test_wrong_microsoft_identity_does_not_read_or_reply(self):
        for other in (None, {"oid":"wrong", "email":IDENTITY["email"]},
                      {"oid":IDENTITY["oid"], "email":"wrong@example.test"}):
            self.assertIsNone(handle(BINDING, EVENT, lambda: other, self.claim, self.invoke))
        self.assertEqual(self.calls, [])

    def test_message_replay_does_not_dispatch_twice(self):
        self.assertIsNotNone(self.run_event(EVENT))
        self.assertIsNone(self.run_event(EVENT))
        self.assertEqual(sum(isinstance(x, tuple) for x in self.calls), 1)

    def test_query_routing(self):
        cases = [
            ("Quais lançamentos fiz hoje?", "consultar_lancamentos_do_dia", {"data":"2026-12-22"}),
            ("Quanto gastei na obra Xavante?", "consolidar_custos_obra", {"obra":"Xavante"}),
            ("Comparar preços de prego", "comparar_precos_fornecedores", {"produto":"prego"}),
            ("Quanto paguei no contrato 123?", "totalizar_pagamentos_contrato", {"id_contrato":123}),
            ("Notas fiscais pendentes", "consultar_notas_pendentes", {}),
            ("Provisões pendentes", "consultar_provisoes_pendentes", {}),
            ("/presencas ontem", "consultar_presencas", {"data":"2026-12-21"}),
            ("/detalhar 42", "detalhar_lancamento", {"id":42}),
            ("/buscar Cofer", "consultar_lancamentos", {"busca":"Cofer"}),
        ]
        for i, (text, name, args) in enumerate(cases):
            with self.subTest(text=text):
                self.run_event(replace(EVENT, message_id=f"id{i}", text=text))
                self.assertEqual(self.calls[-1], (IDENTITY, name, args))

    def test_model_cannot_mutate_or_access_arbitrary_parameters(self):
        for i, result in enumerate([
            ("operar_energetico", {"texto":"pagar", "confirmar":True}),
            ("consultar_lancamentos", {"url":"https://example.test/secret"}),
            ("consultar_lancamentos_do_dia", {"todos":True}),
            ("detalhar_lancamento", {"id":True}),
            ("consultar_saldo_sicoob", {"conta":"outra"}),
        ]):
            answer = self.run_event(replace(EVENT, message_id=f"blocked{i}", text="faça algo"),
                                    resolve_intent=lambda *a, value=result: value)
            self.assertIn("não autorizada", answer)
        self.assertFalse(any(isinstance(x, tuple) for x in self.calls))

    def test_dispatch_uses_bound_destination_only(self):
        outbound = []
        send = lambda *a: outbound.append(a)
        self.assertFalse(dispatch_message(BINDING, replace(EVENT, sender_phone=OTHER),
                          self.verify, self.claim, self.invoke, send))
        self.assertEqual(outbound, [])
        self.assertTrue(dispatch_message(BINDING, EVENT, self.verify, self.claim, self.invoke, send))
        self.assertEqual(outbound[0][0:2], (OWNER, EVENT.message_id))
        self.assertIn("R$ 123,45", outbound[0][2])

    def test_microsoft_error_ignored_before_model_and_read(self):
        def broken():
            raise RuntimeError("private")
        self.assertIsNone(handle(BINDING, EVENT, broken, self.claim, self.invoke))
        self.assertEqual(self.calls, [])

    def test_backend_exception_redacted(self):
        def broken(*args):
            raise RuntimeError("private-token not for output")
        answer = handle(BINDING, EVENT, self.verify, self.claim, broken)
        self.assertNotIn("private-token", answer)

    def test_synthetic_number_validation(self):
        for invalid in ("123@lid", "", "phone:"+OWNER, "00"+OWNER):
            with self.assertRaises(ValueError):
                Binding(BOT, invalid, "id", "owner@example.test")


class BridgeTests(unittest.TestCase):
    def setUp(self):
        self.calls = []
        def call(identity, payload):
            self.calls.append((identity, payload))
            if payload["action"] == "launch_gallery":
                if payload["operation"] == "snapshot":
                    return {"status":"processed", "launchGallery":{"count":2,"rows":[
                        {"fields":{"PRODUTO":"PREGO 17X21"}}, {"fields":{"PRODUTO":"PREGO 18X30"}}]}}
                return {"status":"processed", "launchGallery":{"resumo":{"valor_total":300}, "grupos":[]}}
            if payload["action"] == "sicoob_balance":
                return {"status":"processed","sicoobBalance":{"balanceCents":12345,"asOf":"2026-12-22"}}
            return {"status":"processed","pendingNotes":{"rows":[{"id":1}]}}
        self.invoke = make_dispatcher(call)

    def test_native_reports_route(self):
        self.invoke(IDENTITY, "consolidar_custos_obra", {"obra":"XAVANTE"})
        self.assertEqual(self.calls[-1][1], {"action":"launch_gallery","operation":"report",
            "payload":{"kind":"project_costs","branch":"XAVANTE","page":1}})
        self.invoke(IDENTITY, "totalizar_pagamentos_contrato", {"id_contrato":12})
        self.assertEqual(self.calls[-1][1]["payload"]["kind"], "contract_payments")
        self.invoke(IDENTITY, "comparar_precos_fornecedores", {"produto":"PREGO 17X21", "produto_exato":True})
        self.assertEqual(self.calls[-1][1]["payload"]["product"], "PREGO 17X21")

    def test_ambiguous_product_requests_precision(self):
        result = self.invoke(IDENTITY, "comparar_precos_fornecedores", {"produto":"PREGO"})
        self.assertIn("Informe o nome exato", result["notice"])
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(self.calls[0][1]["operation"], "snapshot")

    def test_sicoob_and_pending_forward(self):
        self.assertEqual(self.invoke(IDENTITY, "consultar_saldo_sicoob", {})["saldo"], 123.45)
        self.assertEqual(self.invoke(IDENTITY, "consultar_notas_pendentes", {})["count"], 1)

    def test_write_never_reaches_bridge(self):
        with self.assertRaises(ValueError):
            self.invoke(IDENTITY, "operar_energetico", {"confirmar":True})
        self.assertEqual(self.calls, [])


if __name__ == "__main__":
    unittest.main()
