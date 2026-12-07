import unittest

from build_alert_flow import RECIPIENT, build_definition


class AlertDefinitionTests(unittest.TestCase):
    def setUp(self):
        self.definition = build_definition()
        self.actions = self.definition['actions']
        self.monitor = self.actions['Conferir_provisoes']['actions']

    def test_snapshot_precedes_the_writer_and_verification_follows_it(self):
        trigger = self.definition['triggers']['Diario']
        self.assertEqual(trigger['recurrence']['schedule'], {'hours': [9], 'minutes': [45]})
        self.assertEqual(trigger['runtimeConfiguration']['concurrency']['runs'], 1)
        self.assertIn('T13:00:00Z', self.monitor['Limite_da_rotina']['inputs'])
        self.assertEqual(self.monitor['Aguardar_rotina']['runAfter'], {'Ocorrencias_esperadas': ['Succeeded']})
        self.assertIn('T11:00:00', self.monitor['Aguardar_rotina']['inputs']['until']['timestamp'])
        loop = self.monitor['Conferir_cada_ocorrencia']
        self.assertEqual(loop['runAfter'], {'Aguardar_rotina': ['Succeeded']})
        self.assertEqual(loop['foreach'], "@body('Ocorrencias_esperadas')")

    def test_provisions_are_matched_to_the_original_id_and_date_without_checking_value(self):
        loop = self.monitor['Conferir_cada_ocorrencia']['actions']
        checks = loop['Consultar_ocorrencia']['actions']['Se_tem_data']['actions']
        parameters = checks['Ler_provisoes']['inputs']['parameters']
        self.assertIn("IDRECORRENCIA eq '@{items('Conferir_cada_ocorrencia')?['Id']}'", parameters['parameters/uri'])
        self.assertEqual(parameters['parameters/method'], 'GET')
        self.assertNotIn('VALORTOTAL', parameters['parameters/uri'])
        date_filter = checks['Provisoes_da_data']['inputs']['where']
        self.assertIn("startsWith(string(item()?['DATA'])", date_filter)
        self.assertIn("formatDateTime(items('Conferir_cada_ocorrencia')?['DATAFIM']", date_filter)
        self.assertIn("length(body('Provisoes_da_data'))", checks['Se_falta_provisao']['expression']['equals'][0])

    def test_source_and_lookup_failures_can_alert_without_writing_financial_data(self):
        scope = self.actions['Registrar_falha_geral']
        self.assertEqual(scope['runAfter'], {'Conferir_provisoes': ['Failed', 'TimedOut']})
        loop = self.monitor['Conferir_cada_ocorrencia']['actions']
        self.assertEqual(loop['Registrar_falha_da_ocorrencia']['runAfter'],
                         {'Consultar_ocorrencia': ['Failed', 'TimedOut']})
        for name in ('Validar_leitura',):
            self.assertIn('nextLink', self.monitor[name]['inputs'])

        condition = self.actions['Enviar_se_houver_alertas']
        self.assertIn('length(variables', condition['expression']['greater'][0])
        sender = condition['actions']['Enviar_email']
        self.assertEqual(sender['inputs']['host']['operationId'], 'SendEmailV2')
        self.assertEqual(sender['inputs']['parameters']['emailMessage/To'], RECIPIENT)
        self.assertEqual(sender['inputs']['retryPolicy'],
                         {'type': 'exponential', 'count': 3, 'interval': 'PT30S'})
        self.assertEqual(RECIPIENT, 'bernardonotini@energeticabr.com')
