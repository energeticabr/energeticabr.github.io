import unittest
from mcp_launch_reports import read_report
from patch_backend import patch_bridge


def record(id_, **overrides):
    return {"ID": id_, "DATA": "2026-12-22T15:00:00Z", "DATA PGTO EFETUADO": "2026-12-23T15:00:00Z",
            "FILIAL": "XAVANTE", "FORNECEDOR": "COFER", "PRODUTO": "PREGO",
            "ETAPA": "ESTRUTURA", "QUANTIDADE": 20, "VALOR UNITÁRIO": "10,00", "FRETE": 30,
            "UN": "KG", "CONTRATO": 12, "MEDICAOPARCIAL": 5, "TIPO TRANSAÇÃO": "CUSTO"} | overrides


class Gallery:
    def __init__(self, rows=(), missing=None):
        self.rows = rows
        self.calls = []
        self.metadata = []
        self.missing = missing

    def _projection(self, name, fields):
        assert name == "LANCAMENTOS"
        self.metadata.append(tuple(fields))
        self.projected = {f: "Id" if f == "ID" else f.replace(" ", "_") for f in fields if f != self.missing}
        return self.projected

    def _field(self, name, field):
        return {"TypeAsString": "Number" if field == "CONTRATO" else "Text"}

    def _list_endpoint(self, name):
        return "web/lists/GetByTitle('LANCAMENTOS')"

    def _pages(self, endpoint, params):
        self.calls.append((endpoint, params))
        for row in self.rows:
            yield {internal: row.get(label) for label, internal in self.projected.items()}


class ReportTests(unittest.TestCase):
    def test_prices_weighted_and_units_separate(self):
        rows = [record(1),
                record(2, QUANTIDADE=10, **{"VALOR UNITÁRIO": 16, "FRETE": 0}),
                record(3, FORNECEDOR="OUTRO", **{"VALOR UNITÁRIO": 14}),
                record(4, UN="CX", QUANTIDADE=1, **{"VALOR UNITÁRIO": 200}),
                record(5, PRODUTO="MANTA"),
                record(6, **{"TIPO TRANSAÇÃO": "RECEITA"})]
        service = Gallery(rows)
        result = read_report(service, {"kind": "prices", "product": "PREGO"})
        self.assertEqual(result["resumo"]["quantidade_lancamentos"], 4)
        self.assertEqual(result["quantidade_grupos"], 3)
        cofer = next(g for g in result["grupos"] if g["FORNECEDOR"] == "COFER" and g["UN"] == "KG")
        self.assertEqual(cofer["valor_total"], 390)
        self.assertEqual(cofer["quantidade"], 30)
        self.assertEqual(cofer["preco_unitario_medio_ponderado_sem_frete"], 12)
        self.assertEqual({r["id"] for r in cofer["ultimos_lancamentos"]}, {"1", "2"})
        self.assertEqual(len(service.calls), 1)
        self.assertIn("PRODUTO eq 'PREGO'", service.calls[0][1]["$filter"])

    def test_contract_only_linked_paid_rows_with_payment_date(self):
        service = Gallery([record(1), record(2, CONTRATO=122), record(3, **{"DATA PGTO EFETUADO": ""}),
                           record(4, CONTRATO=12.0, **{"MEDICAOPARCIAL": 3, "FRETE": 0}),
                           record(5, **{"TIPO TRANSAÇÃO": "RECEITA"})])
        result = read_report(service, {"kind": "contract_payments", "contract": 12,
                                       "start": "2026-12-23", "end": "2026-12-23"})
        self.assertEqual(result["resumo"]["valor_total"], 430)
        self.assertEqual(result["resumo"]["quantidade_lancamentos"], 2)
        self.assertIn("CONTRATO eq 12", service.calls[0][1]["$filter"])
        self.assertIn("DATA_PGTO_EFETUADO ge datetime'2026-12-23T03:00:00Z'", service.calls[0][1]["$filter"])
        self.assertEqual(len(service.calls), 1)

    def test_project_costs_both_payment_states_and_no_revenue(self):
        service = Gallery([record(1), record(2, ETAPA="FUNDAÇÃO", **{"DATA PGTO EFETUADO": None}),
                           record(3, FILIAL="OUTRA"), record(4, **{"TIPO TRANSAÇÃO": "DESPESA"}),
                           record(5, **{"DATA": "2026-12-22T02:59:59Z"})])
        result = read_report(service, {"kind": "project_costs", "branch": "XAVANTE",
                                       "start": "2026-12-22", "end": "2026-12-22"})
        self.assertEqual(result["resumo"]["valor_total"], 460)
        self.assertEqual(result["resumo"]["pagos"]["valor_total"], 230)
        self.assertEqual(result["resumo"]["sem_data_pagamento"]["valor_total"], 230)
        self.assertEqual(result["quantidade_grupos"], 2)

    def test_invalid_values_not_silent_zero_and_units_unknown(self):
        service = Gallery([record(1), record(2, **{"VALOR UNITÁRIO": None}), record(3, UN="")])
        result = read_report(service, {"kind": "prices", "product": "PREGO"})
        self.assertIsNone(result["resumo"]["valor_total"])
        self.assertEqual(result["resumo"]["subtotal_confirmado"], 460)
        self.assertEqual(result["resumo"]["lancamentos_sem_valor"], 1)
        for group in result["grupos"]:
            self.assertIsNone(group["preco_unitario_medio_ponderado_sem_frete"])

    def test_invalid_parameters_before_any_io(self):
        service = Gallery()
        for payload in ({}, {"kind": "prices", "product": "X", "list": "OTHER"},
                        {"kind": "prices", "product": ["X"]},
                        {"kind": "contract_payments", "contract": True},
                        {"kind": "project_costs", "branch": "X", "start": "2026-13-01"},
                        {"kind": "prices", "product": "X", "page": True},
                        {"kind": "prices", "product": "X", "start": "2026-12-23", "end": "2026-12-22"}):
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                read_report(service, payload)
        self.assertEqual(service.calls, [])
        self.assertEqual(service.metadata, [])

    def test_odata_escape(self):
        service = Gallery()
        read_report(service, {"kind": "prices", "product": "D'ÁGUA"})
        self.assertEqual(service.calls[0][1]["$filter"], "PRODUTO eq 'D''ÁGUA'")

    def test_projection_required(self):
        service = Gallery(missing="VALOR UNITÁRIO")
        with self.assertRaises(ValueError):
            read_report(service, {"kind": "prices", "product": "PREGO"})
        self.assertEqual(service.calls, [])

    def test_duplicate_id_fails(self):
        with self.assertRaises(ValueError):
            read_report(Gallery([record(1), record(1)]), {"kind": "prices", "product": "PREGO"})

    def test_all_groups_before_response_pagination(self):
        service = Gallery(record(i, FORNECEDOR=f"F{i}") for i in range(1, 56))
        result = read_report(service, {"kind": "prices", "product": "PREGO", "page": 2})
        self.assertEqual(result["resumo"]["valor_total"], 55 * 230)
        self.assertEqual(result["quantidade_grupos"], 55)
        self.assertEqual(result["paginas"], 2)
        self.assertEqual(len(result["grupos"]), 5)

    def test_patch_retains_activity_and_wrapper(self):
        source = b'''def portal(operation, payload, identity):
    if operation not in {
            "snapshot", "detail", "schema", "update", "delete", "payment", "measurement", "activity",
            "attachment", "attachment_add", "attachment_delete", "signature",
    }:
        return
    if True:
        with lock:
            service = LaunchGalleryService(self.engine)
            if operation == "activity":
                from mcp_launch_activity import read_activity
                result = read_activity(service, identity, payload)
            else:
                result = service.handle(operation, payload)
            return result
'''
        patched = patch_bridge(source)
        self.assertIn(b'elif operation == "report":', patched)
        self.assertIn(b'result = read_activity(service, identity, payload)', patched)
        self.assertIn(b'with lock:', patched)
        with self.assertRaises(RuntimeError):
            patch_bridge(patched)


if __name__ == "__main__":
    unittest.main()
