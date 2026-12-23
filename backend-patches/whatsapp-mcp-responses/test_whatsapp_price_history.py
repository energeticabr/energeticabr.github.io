import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from whatsapp_database import plan_from_fields
from whatsapp_mcp import parse_model_reply
from whatsapp_price_history import complete_price_plan, historical_prices, price_history_requested, product_match
from whatsapp_tables import render_table


EVENT = {'sender': 'private', 'message_id': 'prices', 'text': 'Compare esse orçamento com todas as compras da filial 004'}


class PriceHistoryTests(unittest.TestCase):
    def test_matching_keeps_diameters_and_specifications_distinct(self):
        self.assertIsNone(product_match('CA50 10 mm reto 12 m', 'VERGALHÃO 12,5MM'))
        self.assertIsNone(product_match('CA60 5 mm reto 12 m', 'VERGALHÃO 8 MM'))
        self.assertIn('apresentação diferente', product_match('CA60 5 mm reto 12 m', 'VERGALHAO ESTRIBO 5MM'))
        self.assertIn('classe diferente', product_match('CA60 5 mm reto 12 m', 'VERGALHAO CA50 5MM CORT/DOBR'))
        self.assertIn('apresentação diferente', product_match('101894 - CA60 5,00 NERV RETO 12,0 M FX 2000 KG', 'VERGALHAO ESTRIBO 5MM'))
        self.assertEqual(product_match('CIMENTO CP II', 'CIMENTO CP II'), 'Mesmo cadastro')

    def test_model_selects_history_and_scope_is_verified(self):
        question = EVENT['text']
        self.assertTrue(price_history_requested(question))
        self.assertFalse(price_history_requested('Quanto foi comprado da Arcelor nesse mesmo período'))
        reply = {'kind': 'database_lookup', 'text': 'Pesquisa', 'fields': [
            {'field': 'BASE', 'value': 'LANCAMENTOS'},
            {'field': 'OPERACAO', 'value': 'historico_precos'},
            {'field': 'FILTRO:FORNECEDOR', 'value': 'ARCELOR'},
            {'field': 'FILTRO:FAMILIA', 'value': 'ferragem'},
            {'field': 'FILTRO_GTE:DATA', 'value': '2026-09-22'}],
            'lines': [{'product': 'CA60 5 mm reto 12 m', 'unit': 'kg', 'quantity': 347.76, 'unit_price': 5.94}]}
        response = {'status': 'completed', 'output': [{'type': 'message', 'content': [
            {'type': 'output_text', 'text': json.dumps(reply)}]}]}
        plan = parse_model_reply(response, require_price_history=True)
        plan = complete_price_plan(plan, plan['price_items'], question)
        self.assertEqual(plan['filters'], [{'field': 'FILIAL', 'operator': 'contains', 'value': '004'}])
        self.assertEqual(plan['price_items'][0]['unit_price'], '5.94')

    def test_minimum_is_separate_by_product_and_unit_and_sorted_by_date(self):
        labels = ['ID', 'DATA', 'PRODUTO', 'FORNECEDOR', 'FILIAL', 'QUANTIDADE', 'UN', 'VALOR UNITÁRIO', 'TIPO TRANSAÇÃO']
        columns = {label: {'name': label, 'internal': label, 'type': 'DateTime' if label == 'DATA' else 'Text'} for label in labels}
        def row(identifier, purchased, unit, price, product='VERGALHAO ESTRIBO 5MM', branch='004 - EDIFÍCIO XAVANTE'):
            return dict(zip(labels, [identifier, purchased, product, 'FORNECEDOR', branch, 10, unit, price, 'CUSTO']))
        raw = [
            row(5, '2026-12-15', 'KG', '5.90'), row(1, '2026-01-02', 'KG', '5.75'),
            row(2, '2026-02-02', None, '1.00'), row(3, '2026-03-02', 'BARRAS', '4.00'),
            row(4, '2026-04-02', 'KG', '5.75'), row(6, '2026-06-01', 'KG', '2.00', branch='003'),
            row(7, '2026-07-01', 'KG', '3.00', product='VERGALHÃO 10MM'),
        ]
        plan = complete_price_plan(plan_from_fields([]), [{'product': 'CA60 5 mm reto 12 m',
                                   'unit': 'kg', 'quantity': 347.76, 'unit_price': 5.94}], EVENT['text'])
        with patch('whatsapp_database.rows', return_value=raw), patch('whatsapp_database.source_snapshot', return_value=(len(raw), 'stable', None)), \
                patch('whatsapp_price_history.render_table', return_value=[{'type': 'image', 'path': 'table.png'}]) as renderer:
            messages = historical_prices(None, {}, columns, plan, EVENT)
        args, kwargs = renderer.call_args
        table = args[1]
        self.assertEqual([entry[1] for entry in table], ['1', '2', '3', '4', '5'])
        self.assertEqual(kwargs['highlights'], {(0, 6), (2, 6), (3, 6)})
        text = '\n'.join(message.get('text', '') for message in messages)
        self.assertIn('R$ 5,75/kg', text)
        self.assertIn('especificações semelhantes', text)
        self.assertIn('1 registro(s) sem unidade', text)

    def test_image_contains_green_minimum_cell(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as directory:
            output = render_table(['Data', 'Valor unitário'],
                                  [['01/01/2026', 'R$ 5,75'], ['02/01/2026', 'R$ 6,15']],
                                  EVENT, root=Path(directory), title='Histórico de preços', highlights={(0, 1)})
            with Image.open(output[0]['path']) as image:
                colors = dict((color, count) for count, color in image.getcolors(image.width * image.height))
                self.assertGreater(colors.get((209, 244, 223), 0), 100)


if __name__ == '__main__':
    unittest.main()
