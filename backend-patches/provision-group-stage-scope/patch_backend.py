"""Offer one stage selection for all selected provisions with a blank stage."""
from pathlib import Path
import sys


def replace_once(source, before, after):
    if source.count(before) != 1:
        raise RuntimeError("Unexpected provision description worker revision")
    return source.replace(before, after, 1)


def change(source):
    source = replace_once(source, """        launch_phase = group.get('launch_phase') == 'choosing'
        editing_launch = group.get('editing_common') and group.get('editing_phase') == 'field'
        for step in flow['steps']:
            key = step['key']
""", """        launch_phase = group.get('launch_phase') == 'choosing'
        editing_launch = group.get('editing_common') and group.get('editing_phase') == 'field'
        stage_scope = state.get('answers', {}).get('description_stage_scope') or group.get('stage_scope')
        missing_stages = sum(not _text(row.get('ETAPA'))
                             for row in group['children'][group['index']:])
        ask_stage_scope = (group.get('stage_per_line') and not group.get('prepared')
                           and group.get('review_phase') != 'overview'
                           and not launch_phase and not editing_launch and not stage_scope
                           and not _text(state['fields'].get('ETAPA')) and missing_stages > 1)
        for step in flow['steps']:
            key = step['key']
            # This authorization slot is already hidden during individual
            # line preparation. Keep the indices of persisted drafts stable.
            if key == 'autorizar_novo_lancamento_baixa' and ask_stage_scope:
                step.clear()
                step.update({
                    'key': 'description_stage_scope', 'kind': 'selection', 'persist': False,
                    'editable': False, 'button_label': 'ESCOLHER ATRIBUIÇÃO',
                    'prompt': f'{missing_stages} PROVISÕES ESTÃO SEM ETAPA. '
                              'DESEJA ATRIBUIR A MESMA ETAPA A TODAS OU INDIVIDUALMENTE?',
                    'source': {'type': 'static', 'options': [
                        {'id': 'description_stage_all', 'title': 'MESMA ETAPA PARA TODAS', 'value': 'all'},
                        {'id': 'description_stage_individual', 'title': 'ATRIBUIR INDIVIDUALMENTE', 'value': 'individual'},
                    ]},
                })
                continue
""")
    source = replace_once(source, """                    step['prompt'] = f"QUAL É A ETAPA DA PROVISÃO {state['fields']['ID PROVISÃO']}?"
""", """                    if stage_scope == 'all':
                        step['prompt'] = 'QUAL É A ETAPA PARA TODAS AS PROVISÕES SEM ETAPA?'
                    else:
                        step['prompt'] = f"QUAL É A ETAPA DA PROVISÃO {state['fields']['ID PROVISÃO']}?"
""")
    source = replace_once(source, """        state['answers'] = {}
        state['selections'] = {}
        state['step_index'] = 1
""", """        state['answers'] = {}
        if group.get('stage_per_line') and group.get('shared_stage') and not _text(state['fields'].get('ETAPA')):
            shared_stage = group['shared_stage']
            state['fields']['ETAPA'] = shared_stage['value']
            state['display_values']['ETAPA'] = shared_stage['display']
            state['answers']['etapa_baixa'] = shared_stage['value']
        elif (group.get('stage_per_line') and group.get('review_version') == 1
              and entry and entry['answers'].get('etapa_baixa')):
            state['answers']['etapa_baixa'] = entry['answers']['etapa_baixa']
        state['selections'] = {}
        state['step_index'] = 1
""")
    source = replace_once(source, """        entry = {key: copy.deepcopy(state.get(key) or {}) for key in ('fields', 'answers', 'display_values')}
        entry['relink_authorized'] = bool(state.get('payment_settlement_relink_authorized'))
""", """        stage_scope = state.get('answers', {}).get('description_stage_scope')
        if stage_scope:
            group['stage_scope'] = stage_scope
            if stage_scope == 'all':
                group['shared_stage'] = {'value': state['fields']['ETAPA'],
                                         'display': state['display_values']['ETAPA']}
        entry = {key: copy.deepcopy(state.get(key) or {}) for key in ('fields', 'answers', 'display_values')}
        entry['relink_authorized'] = bool(state.get('payment_settlement_relink_authorized'))
""")
    compile(source, 'provision_description_settlement.py', 'exec')
    return source


if __name__ == '__main__':
    path = Path(sys.argv[1]) / 'worker' / 'provision_description_settlement.py'
    candidate = change(path.read_text(encoding='utf-8'))
    path.write_bytes(candidate.encode('utf-8'))
