import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from whatsapp_mcp import route_whatsapp
from whatsapp_tables import formatted_messages, table_sections, column_widths, wrap_cell, requested_formats, report_followup


EVENT = {'sender': 'private', 'message_id': '1', 'conversation_id': 'c',
         'kind': 'text', 'text': 'Liste todas as compras de cimento'}
HEADER = '| Data | ID | Fornecedor | Produto | Quantidade | Valor unitário | Total |'
DIVIDER = '| --- | --- | --- | --- | --- | --- | --- |'
ROWS = [
    f'| 19/12/2026 | {4118 + index} | ML COMÉRCIO CIMENTO | CIMENTO CP IV 50 KG | 30 un | R$ 30,50 | R$ 915,00 |'
    for index in range(10)
]
ANSWER = '\n'.join(['Encontrei 10 compras.', '', HEADER, DIVIDER, *ROWS, '', 'Total: R$ 9.150,00.'])


class TableTests(unittest.TestCase):
    def test_requested_media_is_not_confused_with_receiving_attachment(self):
        self.assertEqual(requested_formats('Liste as compras em uma foto'), {'image'})
        self.assertTrue(report_followup('Liste as compras em uma foto'))
        self.assertTrue(report_followup('Gere um PDF disso'))
        self.assertEqual(requested_formats('Gere um PDF e uma imagem'), {'image', 'pdf'})
        self.assertEqual(requested_formats('Analise a foto que enviei'), set())
        self.assertEqual(requested_formats('Envie o PDF do contrato Israel'), set())
        self.assertFalse(report_followup('Liste as compras de cimento em PDF'))

    def test_natural_requests_reference_the_previous_answer(self):
        cases = {
            'Consegue colocar isso em um PDF?': {'pdf'},
            'Você conseguiria me mandar isso em uma imagem?': {'image'},
            'Poderia transformar a resposta anterior em PDF?': {'pdf'},
            'Tem como passar os dados acima para um PDF?': {'pdf'},
            'É possível colocar os registros em um PDF?': {'pdf'},
            'Me envie isso em tabela': {'image'},
            'Gere um PDF dessa tabela': {'pdf'},
            'Me envia essa tabela em PDF': {'pdf'},
            'Pode colocar o que você acabou de mostrar em PDF?': {'pdf'},
            'Pode ser PDF?': {'pdf'},
            'Gere um PDF e uma imagem': {'pdf', 'image'},
        }
        for question, formats in cases.items():
            with self.subTest(question=question):
                self.assertEqual(requested_formats(question), formats)
                self.assertTrue(report_followup(question))
        self.assertFalse(report_followup('Consegue colocar as compras de cimento em PDF?'))
        self.assertEqual(requested_formats('Analise a foto da lista'), set())

    def test_refusal_is_not_exported_as_a_pdf(self):
        event = {**EVENT, 'text': 'Consegue colocar isso em um PDF?'}
        failure = [{'type': 'text', 'text': 'Não consegui consultar essa base de dados agora.'}]
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(formatted_messages(failure, event, root=Path(tmp)), failure)

    def test_explicit_image_handles_delimited_report_without_markdown_divider(self):
        answer = '\n'.join(['Compras — ML Comércio Cimento', HEADER.strip('| '), *[row.strip('| ') for row in ROWS]])
        event = {**EVENT, 'text': 'Liste as compras em uma foto'}
        with tempfile.TemporaryDirectory() as tmp:
            output = formatted_messages([{'type': 'text', 'text': answer}], event, root=Path(tmp))
            images = [item for item in output if item['type'] == 'image']
            self.assertTrue(images)
            self.assertIn('10 de 10', images[-1]['caption'])

    def test_explicit_pdf_and_image_generate_files_for_tables_and_prose(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as tmp:
            event = {**EVENT, 'text': 'Gere um PDF e uma imagem'}
            for content in (ANSWER, 'Relatório de acompanhamento.\nAguardando parecer.\nÚltima análise: 22/12/2026.'):
                output = formatted_messages([{'type': 'text', 'text': content}], event, root=Path(tmp))
                pdf = next(item for item in output if item['type'] == 'document')
                self.assertEqual(pdf['mimeType'], 'application/pdf')
                self.assertTrue(Path(pdf['path']).read_bytes().startswith(b'%PDF-'))
                self.assertTrue(any(item['type'] == 'image' for item in output))
                for item in output:
                    if item['type'] == 'image':
                        with Image.open(item['path']) as image:
                            self.assertEqual(image.format, 'PNG')

    def test_markup_table_preserves_cells_and_summary(self):
        sections = list(table_sections(ANSWER))
        self.assertEqual(sections[0], ('text', 'Encontrei 10 compras.'))
        self.assertEqual(sections[1][1][0][2], 'Fornecedor')
        self.assertEqual(sections[1][1][1][9][1], '4127')
        self.assertEqual(sections[2], ('text', 'Total: R$ 9.150,00.'))

    def test_numbered_cement_list_infers_columns_and_keeps_options(self):
        text = '\n'.join(f'{index + 1}) 19/12/2026 — ID {4118 + index} — ML COMERCIO CIMENTO — CIMENTO CP IV 50 KG — 30 un — R$ 30,50/un — total R$ 915,00'
                         for index in range(10))
        columns, rows = list(table_sections(text))[0][1]
        self.assertEqual(columns, ['Data', 'Opção / ID', 'Fornecedor', 'Produto', 'Quantidade', 'Valor unitário', 'Total'])
        self.assertEqual(rows[9][1], '10 · ID 4127')
        self.assertEqual(rows[9][-1], 'total R$ 915,00')

    def test_pages_retain_all_rows_and_original_document(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as tmp:
            document = {'type': 'document', 'path': 'original.pdf'}
            text = ['Encontrei 30 compras.', HEADER, DIVIDER, *(ROWS * 3), 'Total encontrado.']
            messages = formatted_messages([{'type': 'text', 'text': '\n'.join(text)}, document], EVENT, root=Path(tmp))
            self.assertEqual(messages[0]['text'], 'Encontrei 30 compras.')
            self.assertEqual(messages[-2]['text'], 'Total encontrado.')
            self.assertEqual(messages[-1], document)
            images = [message for message in messages if message['type'] == 'image']
            self.assertGreater(len(images), 1)
            self.assertIn('30 de 30', images[-1]['caption'])
            for item in images:
                with Image.open(item['path']) as rendered:
                    self.assertEqual(rendered.format, 'PNG')
                    self.assertGreater(rendered.width, 1000)
                    self.assertLessEqual(rendered.height, 1550)

    def test_dates_and_prices_fit_in_a_single_line(self):
        from PIL import ImageFont
        font = ImageFont.truetype('DejaVuSans.ttf', 29)
        bold = ImageFont.truetype('DejaVuSans-Bold.ttf', 29)
        columns, rows = list(table_sections(ANSWER))[1][1]
        widths = column_widths(columns, rows, font, bold)
        for index in (0, 5, 6):
            self.assertEqual(len(wrap_cell(rows[0][index], font, widths[index] - 24)), 1)
        self.assertEqual(len(wrap_cell('Quantidade', bold, widths[4] - 24)), 1)

    def test_wide_table_repeats_common_properties_in_the_image_header(self):
        header = HEADER[:-1] + '| Filial | Etapa |'
        divider = DIVIDER[:-1] + '| --- | --- |'
        rows = [row[:-1] + '| EDIFÍCIO XAVANTE | ALVENARIA |' for row in ROWS]
        with tempfile.TemporaryDirectory() as tmp:
            output = formatted_messages([{'type': 'text', 'text': '\n'.join([header, divider, *rows])}],
                                        EVENT, root=Path(tmp))
            self.assertEqual(len(output), 1)
            self.assertEqual(output[0]['type'], 'image')
            self.assertIn('1–10 de 10', output[0]['caption'])

    def test_short_text_and_explicit_text_preference_stay_text(self):
        simple = [{'type': 'text', 'text': 'Foram 10 compras.'}]
        self.assertEqual(formatted_messages(simple, EVENT), simple)
        table = [{'type': 'text', 'text': ANSWER}]
        self.assertEqual(formatted_messages(table, {**EVENT, 'text': 'Liste em texto'}), table)
        with patch('whatsapp_tables.render_table', side_effect=OSError):
            self.assertEqual(formatted_messages(table, EVENT), table)

    def test_private_whatsapp_route_sends_table_images(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            config = root / 'config.json'
            config.write_text('{"sender_ids":["private"]}')
            bridge = SimpleNamespace(engine=SimpleNamespace(_event_allowed=lambda _: True))
            with patch('whatsapp_mcp.formatted_messages', side_effect=lambda msgs, event: formatted_messages(msgs, event, root=root)):
                reply = route_whatsapp(bridge, {'channelId': 'whatsmeow-whatsapp'}, lambda _: [EVENT],
                                       config_path=config, reply=lambda *_: ANSWER,
                                       control_for=lambda _: None, catalog_control=lambda _: None,
                                       continue_launch=lambda *_: None, media_followup=lambda _: False)
            images = [message for message in reply['messages'] if message['type'] == 'image']
            self.assertTrue(images)
            self.assertEqual(images[0]['sender'], 'private')
            self.assertTrue(Path(images[0]['path']).is_file())

    def test_private_whatsapp_route_delivers_requested_pdf(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            config = root / 'config.json'
            config.write_text('{"sender_ids":["private"]}')
            bridge = SimpleNamespace(engine=SimpleNamespace(_event_allowed=lambda _: True))
            event = {**EVENT, 'text': 'Consegue colocar isso em um PDF?'}
            with patch('whatsapp_mcp.formatted_messages', side_effect=lambda msgs, ev: formatted_messages(msgs, ev, root=root)):
                response = route_whatsapp(bridge, {'channelId': 'whatsmeow-whatsapp'}, lambda _: [event],
                                          config_path=config, reply=lambda *_: ANSWER,
                                          control_for=lambda _: None, catalog_control=lambda _: None,
                                          continue_launch=lambda *_: None, media_followup=lambda _: False)
            pdf = next(message for message in response['messages'] if message['type'] == 'document')
            self.assertEqual((pdf['sender'], pdf['mimeType']), ('private', 'application/pdf'))
            self.assertTrue(Path(pdf['path']).read_bytes().startswith(b'%PDF-'))


if __name__ == '__main__':
    unittest.main()
