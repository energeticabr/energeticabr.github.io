import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from whatsapp_mcp import parse_model_reply, route_whatsapp, scheduled_status_response
from whatsapp_scheduled_tasks import format_status, normalized_snapshot, server_tasks, merge_task_history, normalized_subject_history, history_requested


OBSERVED = '2026-12-22T20:03:00+00:00'
TASK = {'id': 'local:betha', 'title': 'Consultar processo Betha', 'status': 'active',
        'last_run': OBSERVED, 'run_status': 'completed', 'result': 'Processo em análise.',
        'result_at': OBSERVED, 'next_run': '2026-12-23T12:00:00+00:00',
        'aliases': ['000069123/2026']}


class ScheduledStatusTests(unittest.TestCase):
    def tasks(self):
        return normalized_snapshot({'schema': 1, 'source': 'local', 'observed_at': OBSERVED,
                                    'tasks': [TASK]}, 'local')['tasks']

    def test_status_uses_recorded_result_and_dates(self):
        result = format_status(['local:betha'], False, self.tasks())
        self.assertIn('Processo em análise.', result)
        self.assertIn('22/12/2026 às 17:03', result)
        self.assertNotIn('23/12/2026 às 09:00', result)
        self.assertNotIn('Fonte', result)
        self.assertNotIn('Sincronizados', result)
        requested = format_status(['local:betha'], False, self.tasks(), question='Qual a próxima execução?')
        self.assertIn('23/12/2026 às 09:00', requested)
        self.assertNotIn('Processo em análise', requested)
        self.assertIn('Qual tarefa', format_status(['invented'], False, self.tasks()))
        self.assertIn('Consultar processo Betha', format_status([], True, self.tasks()))

    def test_quiet_status_uses_verified_baseline_and_last_check(self):
        task = {**self.tasks()[0], 'result': '22/12, às 17h — Processo permanece em análise, sem novas movimentações.',
                'unchanged_since': '2026-12-20T20:02:00+00:00'}
        text = format_status(['local:betha'], False, [task], question='Verifique o processo agora')
        self.assertIn('Processo permanece em análise.', text)
        self.assertIn('Sem novas movimentações desde a análise de 20/12/2026.', text)
        self.assertIn('Última verificação em 22/12/2026 às 17:03.', text)
        self.assertNotIn('Próxima execução', text)
        self.assertNotIn('22/12, às 17h', text)

    def test_quiet_result_without_state_uses_preceding_substantive_result(self):
        task = {**self.tasks()[0], 'result': 'Sem novidades.',
                'prior_result': 'Pedido aprovado, aguardando pagamento.',
                'unchanged_since': '2026-12-22T13:00:00+00:00'}
        text = format_status(['local:betha'], False, [task])
        self.assertIn('Pedido aprovado, aguardando pagamento.', text)
        self.assertIn('22/12/2026', text)

    def test_changed_result_contains_outcome_without_agenda_metadata(self):
        task = {**self.tasks()[0],
                'result': '**Pedido — 22/12, às 17h.** A seguradora aprovou reembolso de R$ 150,00. O pagamento aguarda documentação.'}
        text = format_status(['local:betha'], False, [task])
        self.assertIn('A seguradora aprovou reembolso de R$ 150,00.', text)
        self.assertIn('O pagamento aguarda documentação.', text)
        self.assertNotIn('Pedido —', text)
        self.assertNotIn('Próxima execução', text)

    def test_latest_failed_check_does_not_claim_freshness(self):
        task = {**self.tasks()[0], 'run_status': 'failed', 'last_run': '2026-12-22T23:00:00+00:00'}
        text = format_status(['local:betha'], False, [task])
        self.assertIn('Processo em análise.', text)
        self.assertIn('A verificação mais recente falhou.', text)
        self.assertIn('22/12/2026 às 17:03', text)
        self.assertIn('22/12/2026 às 20:00', text)

    def test_full_subject_history_uses_source_events_not_monitoring_checks(self):
        task = {**self.tasks()[0], 'subject_history': normalized_subject_history({
            'schema': 1, 'subject': 'Processo exemplo', 'source': 'Portal oficial',
            'verified_at': '2026-12-23T01:00:00+00:00', 'current_status': 'Em análise.',
            'events': [
                {'key': '1', 'at': '2026-12-14T18:00:00+00:00', 'description': 'Pedido apresentado.'},
                {'key': '2', 'at': '2026-12-15T14:00:00+00:00', 'description': 'Protocolado.'},
                {'key': '3', 'at': '2026-12-18T11:00:00+00:00', 'description': 'Transferido ao setor.'}],
            'details': ['Não há parecer registrado.']})}
        question = 'Quero todas as movimentações do processo'
        self.assertTrue(history_requested(question))
        result = format_status(['local:betha'], False, [task], question=question)
        self.assertIn('14/12/2026', result)
        self.assertIn('15/12/2026', result)
        self.assertIn('18/12/2026', result)
        self.assertIn('Não há parecer registrado.', result)
        self.assertNotIn('Histórico das verificações', result)
        checks = format_status(['local:betha'], False, [task], question='Histórico das verificações')
        self.assertIn('Histórico das verificações', checks)
        self.assertNotIn('Pedido apresentado.', checks)

    def test_subject_history_is_preserved_when_new_sync_lacks_source_data(self):
        task = {**self.tasks()[0], 'subject_history': normalized_subject_history({
            'schema': 1, 'subject': 'Processo exemplo', 'source': 'Portal oficial',
            'verified_at': OBSERVED, 'events': [{'key': 'a', 'at': OBSERVED, 'description': 'Evento verificado.'}]})}
        current = merge_task_history({'tasks': [self.tasks()[0]]}, {'tasks': [task]})
        self.assertEqual(current['tasks'][0]['subject_history']['events'][0]['description'], 'Evento verificado.')

    def test_history_returns_prior_events_instead_of_current_status(self):
        task = {**self.tasks()[0], 'result': 'Estado atual: em análise.',
                'history': [
                    {'last_run': OBSERVED, 'status': 'completed', 'result': 'Estado atual: em análise.', 'quiet': True},
                    {'last_run': '2026-12-21T20:00:00+00:00', 'status': 'completed', 'result': 'O processo foi encaminhado.'},
                    {'last_run': '2026-12-20T20:00:00+00:00', 'status': 'completed', 'result': 'O pedido foi protocolado.'}]}
        response = format_status(['local:betha'], False, [task], question='E o histórico anterior?')
        self.assertIn('O pedido foi protocolado.', response)
        self.assertIn('O processo foi encaminhado.', response)
        self.assertNotIn('Estado atual: em análise.', response)
        self.assertLess(response.index('protocolado'), response.index('encaminhado'))

    def test_history_does_not_repeat_only_current_result(self):
        response = format_status(['local:betha'], False, self.tasks(), question='E o histórico anterior?')
        self.assertIn('ainda não está registrado', response)
        self.assertNotIn('Processo em análise.', response)

    def test_snapshot_retains_previous_results(self):
        previous = {'tasks': self.tasks()}
        new_item = {**self.tasks()[0], 'last_run': '2026-12-23T20:00:00+00:00',
                    'result_at': '2026-12-23T20:00:00+00:00', 'result': 'Pedido aprovado.'}
        current = merge_task_history({'tasks': [new_item]}, previous)
        self.assertEqual([entry['result'] for entry in current['tasks'][0]['history']],
                         ['Pedido aprovado.', 'Processo em análise.'])

    def test_long_inventory_is_split_without_losing_tasks(self):
        tasks = [{**self.tasks()[0], 'id': f'local:{i}', 'title': f'Tarefa {i} ' + 'X' * 100}
                 for i in range(70)]
        event = {'sender': '123', 'message_id': 'long'}
        with tempfile.TemporaryDirectory() as tmp:
            messages = scheduled_status_response(event, {'all_tasks': True},
                                                journal=Path(tmp) / 'journal.sqlite',
                                                inventory=lambda: tasks)
        self.assertGreater(len(messages), 1)
        self.assertTrue(all(len(message['text']) <= 3500 for message in messages))
        self.assertIn('Tarefa 69', '\n'.join(message['text'] for message in messages))

    def test_strict_source_and_identifier(self):
        with self.assertRaises(ValueError):
            normalized_snapshot({'schema': 1, 'source': 'cloud', 'observed_at': OBSERVED,
                                 'tasks': [TASK]}, 'cloud')

    def test_server_timers_report_real_service_status(self):
        def runner(*args):
            if 'list-unit-files' in args:
                return json.dumps([{'unit_file': 'energetica-x.timer', 'state': 'enabled'},
                                   {'unit_file': 'outside.timer', 'state': 'enabled'}])
            if 'list-timers' in args:
                return json.dumps([{'unit': 'energetica-x.timer', 'activates': 'energetica-x.service',
                                    'last': 1797986880113141, 'next': 1797986940000000}])
            return ('Id=energetica-x.timer\nDescription=Rotina X\nActiveState=active\n\n'
                    'Id=energetica-x.service\nActiveState=failed\nResult=exit-code\nExecMainStatus=1')
        tasks = server_tasks(runner=runner)
        self.assertEqual(len(tasks), 1)
        self.assertEqual(tasks[0]['run_status'], 'failed')
        self.assertEqual(tasks[0]['title'], 'Rotina X')

    def test_model_selection_routes_to_status_without_mcp(self):
        plan = {'kind': 'scheduled_status', 'text': 'Consultando.', 'task_ids': ['local:betha'], 'all_tasks': False}
        selection = parse_model_reply({'status': 'completed', 'output': [{'type': 'message',
                       'content': [{'type': 'output_text', 'text': json.dumps(plan)}]}]})
        with tempfile.TemporaryDirectory() as tmp:
            config = Path(tmp) / 'config.json'
            config.write_text(json.dumps({'sender_ids': ['123']}))
            journal = Path(tmp) / 'journal.sqlite'
            event = {'message_id': '1', 'sender': '123', 'conversation_id': 'c',
                     'kind': 'text', 'text': 'Veja meu processo no Betha'}
            bridge = SimpleNamespace(engine=SimpleNamespace(_event_allowed=lambda event: True))
            result = route_whatsapp(bridge, {'channelId': 'whatsmeow-whatsapp'}, lambda _: [event],
                                    config_path=config, reply=lambda *_: selection,
                                    task_status=lambda ev, answer: scheduled_status_response(
                                        ev, answer, journal=journal, inventory=self.tasks),
                                    catalog_control=lambda _: None, control_for=lambda _: None,
                                    media_followup=lambda _: False)
            self.assertIn('Processo em análise.', result['messages'][0]['text'])
            event['sender'] = 'other'
            result = route_whatsapp(bridge, {'channelId': 'whatsmeow-whatsapp'}, lambda _: [event],
                                    config_path=config, reply=lambda *_: selection)
            self.assertEqual(result['messages'], [])


@unittest.skipUnless(sys.version_info >= (3, 11), 'Local collector needs Python 3.11+')
class LocalRunTests(unittest.TestCase):
    def test_quiet_period_stops_at_prior_analysis_or_failed_run(self):
        from sync_scheduled_tasks import explicitly_quiet, quiet_history
        raw = json.dumps({'text': '<heartbeat><decision>DONT_NOTIFY</decision></heartbeat>'})
        self.assertTrue(explicitly_quiet(raw, 'Processo em análise, sem novas movimentações.'))
        self.assertFalse(explicitly_quiet(raw, 'Pagamento aprovado.'))
        self.assertFalse(explicitly_quiet(raw.replace('DONT_NOTIFY', 'NOTIFY'), 'Sem novidades.'))
        first = {'status': 'completed', 'quiet': True, 'result': 'Sem novidades.', 'result_at': '2026-12-22T20:00:00+00:00'}
        earlier = {'status': 'completed', 'quiet': False, 'result': 'Pagamento aprovado.', 'result_at': '2026-12-21T20:00:00+00:00'}
        self.assertEqual(quiet_history([first, earlier])['unchanged_since'], earlier['result_at'])
        self.assertEqual(quiet_history([first, {'status': 'failed'}, earlier])['unchanged_since'], first['result_at'])

    def test_tasks_sharing_thread_and_quiet_runs(self):
        import sqlite3
        from sync_scheduled_tasks import task_runs
        with sqlite3.connect(':memory:') as db:
            db.execute('CREATE TABLE thread_turns(thread_id, turn_id, status, started_at, completed_at, first_user_item_id, final_agent_item_id)')
            db.execute('CREATE TABLE thread_items(thread_id, turn_id, item_id, item_type, item_json)')
            for name, elapsed in [('betha', 100), ('fairfax', 200)]:
                db.execute('INSERT INTO thread_turns VALUES (?,?,?,?,?,?,?)', ('thread', name, 'completed', elapsed, elapsed+1, 'start', 'end'))
                trigger = {'name': 'automation_run', 'output': f'<heartbeat><automation_id>{name}</automation_id></heartbeat>'}
                answer = {'type': 'agentMessage', 'text': f'<heartbeat><automation_id>{name}</automation_id><decision>DONT_NOTIFY</decision><message>Resultado {name}</message></heartbeat>'}
                for identifier, kind, item in [('start', 'functionCallOutput', trigger), ('end', 'agentMessage', answer)]:
                    db.execute('INSERT INTO thread_items VALUES (?,?,?,?,?)', ('thread', name, identifier, kind, json.dumps(item)))
            self.assertEqual(task_runs(db, 'betha', 'thread')[0]['result'], 'Resultado betha')
            self.assertEqual(task_runs(db, 'fairfax', 'thread')[0]['result'], 'Resultado fairfax')


if __name__ == '__main__':
    unittest.main()
