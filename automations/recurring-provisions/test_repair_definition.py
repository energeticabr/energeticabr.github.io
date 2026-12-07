import copy
import unittest

from repair_definition import repair_definition


class RecurringDefinitionTests(unittest.TestCase):
    def test_blank_values_reach_creation_without_changing_fixed_validation_or_writes(self):
        raw_validation = "@string(decimal(outputs('Valor_texto')))"
        iteration = {
            "foreach": "@body('Recorrencias_com_valor')",
            "runAfter": {"Recorrencias_com_valor": ["Succeeded"]},
            "actions": {
                "Valor_validado": {"inputs": raw_validation},
                "Criar_provisao_se_necessario": {"type": "If"},
                "Update_item": {"runAfter": {"Criar_provisao_se_necessario": ["Succeeded"]}},
            },
        }
        original = {"actions": {
            "Get_items": {},
            "For_each": iteration,
            "Recorrencias_com_valor": {},
            "Recorrencias_aguardando_valor": {},
            "Contas_aguardando_fatura": {},
        }}
        before = copy.deepcopy(original)
        revised = repair_definition(original)
        actions = revised["actions"]
        loop = actions["For_each"]

        self.assertEqual(loop["foreach"], "@outputs('Get_items')?['body/value']")
        self.assertEqual(loop["runAfter"], {"Get_items": ["Succeeded"]})
        self.assertEqual(
            loop["actions"]["Valor_validado"]["inputs"],
            f"@if(empty(outputs('Valor_texto')),'0',{raw_validation[1:]})",
        )
        self.assertEqual(set(actions), {"Get_items", "For_each"})
        for name in ("Criar_provisao_se_necessario", "Update_item"):
            self.assertEqual(loop["actions"][name], iteration["actions"][name])
        self.assertEqual(original, before)
        self.assertEqual(repair_definition(revised), revised)
