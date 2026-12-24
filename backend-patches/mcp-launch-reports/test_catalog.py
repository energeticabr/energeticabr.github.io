import unittest
from mcp_tool_catalog import MCP_TOOLS, dispatch_read_tool


class CatalogTests(unittest.TestCase):
    def test_schema_and_routing(self):
        calls = []
        def transport(*args):
            calls.append(args)
            return {"ok": True}

        self.assertEqual(len(MCP_TOOLS), 3)
        for name, args in [
            ("comparar_precos_fornecedores", {"produto": "PREGO", "obra": "XAVANTE"}),
            ("totalizar_pagamentos_contrato", {"id_contrato": 12, "inicio": "2026-01-01"}),
            ("consolidar_custos_obra", {"obra": "XAVANTE", "pagina": 2}),
        ]:
            self.assertEqual(dispatch_read_tool(name, args, transport), {"ok": True})
        self.assertEqual(calls, [
            ("launch_gallery", "report", {"kind": "prices", "product": "PREGO", "branch": "XAVANTE"}),
            ("launch_gallery", "report", {"kind": "contract_payments", "contract": 12, "start": "2026-01-01"}),
            ("launch_gallery", "report", {"kind": "project_costs", "branch": "XAVANTE", "page": 2}),
        ])
        for t in MCP_TOOLS:
            self.assertTrue(t["annotations"]["readOnlyHint"])
            self.assertFalse(t["inputSchema"]["additionalProperties"])

    def test_bad_parameters_never_call_bridge(self):
        calls = []
        for name, args in [
            ("unknown", {}),
            ("comparar_precos_fornecedores", {}),
            ("totalizar_pagamentos_contrato", {"id_contrato": "12"}),
            ("consolidar_custos_obra", {"obra": "XAVANTE", "list": "OUTRA"}),
            ("consolidar_custos_obra", {"obra": "XAVANTE", "inicio": "ontem"}),
        ]:
            with self.subTest(name=name, args=args), self.assertRaises(ValueError):
                dispatch_read_tool(name, args, lambda *a: calls.append(a))
        self.assertEqual(calls, [])


if __name__ == "__main__":
    unittest.main()
