import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from whatsapp_mcp import parse_model_reply, route_whatsapp, scheduled_status_response
from whatsapp_scheduled_tasks import format_status, normalized_snapshot, server_tasks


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
        self.assertIn('23/12/2026 às 09:00', result)
        self.assertIn('Qual tarefa', format_status(['invented'], False, self.tasks()))
        self.assertIn('Consultar processo Betha', format_status([], True, self.tasks()))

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
