"""Apply the provision stage changes to a copy of the running worker."""
from pathlib import Path
import sys


def replace_once(source, before, after):
    if source.count(before) != 1:
        raise RuntimeError(f"Workflow anchor drift: {before.strip().splitlines()[0]}")
    return source.replace(before, after, 1)


def workflow(source):
    source = replace_once(source, '''                self.config["sharepoint"], state.get(dda_provision_start.SOURCE))
''', '''                self.config["sharepoint"], state.get(dda_provision_start.SOURCE),
                stage_after_branch=state.get("require_provision_stage", False))
''')
    source = replace_once(source, '''            flow = copy.deepcopy(self._description_flow_config(
                state, self.config["sharepoint"]["payment_settlement_flow"]
            ))
''', '''            base = self.config["sharepoint"]["payment_settlement_flow"]
            if state.get("require_provision_stage"):
                base = self._settlement_flow_with_required_stage(base)
            flow = copy.deepcopy(self._description_flow_config(state, base))
''')
    source = replace_once(source, '''        if selected.get(dda_provision_start.SOURCE):
''', '''        # Existing drafts retain their original step indices and navigation history.
        if state["flow"] in {"payment", "payment_settlement"}:
            state["require_provision_stage"] = True
        if selected.get(dda_provision_start.SOURCE):
''')
    source = replace_once(source, '''            missing_update = [
                field for field, value in required_update.items() if value in {None, ""}
            ]
''', '''            if state.get("require_provision_stage"):
                stage = context.get("ETAPA")
                if not str(stage or "").strip():
                    raise RuntimeError("Selecione a etapa da provisão antes de confirmar a baixa.")
                if state.get("answers", {}).get("etapa_baixa"):
                    if not state.get("_description_child_commit"):
                        live = self.sharepoint.get_item_fields(
                            provision_id, ("ETAPA",), target_list=flow["target_list"])
                        current_stage = str(live.get("ETAPA") or "").strip()
                        if current_stage and current_stage != stage:
                            raise RuntimeError("A etapa da provisão mudou. Reabra a baixa para conferir.")
                    required_update["ETAPA"] = stage
            missing_update = [
                field for field, value in required_update.items() if value in {None, ""}
            ]
''')
    return source


def provision_flow(source):
    source = replace_once(source, '''    "dda_provision_source",
''', '''    "dda_provision_source", "require_provision_stage",
''')
    source = replace_once(source, '''        if state.get("dda_provision_source"):
            fields += ((8, "etapa_pagamento_dda", "ETAPA"),)
''', '''        if state.get("require_provision_stage"):
            fields += ((8, "etapa_pagamento", "🏗️ ETAPA"),)
        elif state.get("dda_provision_source"):
            fields += ((8, "etapa_pagamento_dda", "🏗️ ETAPA"),)
''')
    source = replace_once(source, '''            ("IMOVEL", "IMÓVEL"),
            ("OBS", "OBSERVAÇÃO"),
''', '''            ("ETAPA", "ETAPA"),
            ("IMOVEL", "IMÓVEL"),
            ("OBS", "OBSERVAÇÃO"),
''')
    source = replace_once(source, '''                keys = {"produto_pagamento","quantidade_pagamento","valor_unitario_pagamento"}
''', '''                keys = {"produto_pagamento","quantidade_pagamento","valor_unitario_pagamento"}
                if state.get("require_provision_stage") and not str(state["fields"].get("ETAPA") or "").strip():
                    keys.add("etapa_pagamento")
''')
    source = replace_once(source, '''        for line in preview["lines"]:
            details = line["details"]
''', '''        for line, snapshot in zip(preview["lines"], state["provision_lines"]):
            details = line["details"]
            stage = snapshot["fields"].get("ETAPA") if state.get("require_provision_stage") else None
            stage_detail = f"ETAPA {stage} · " if stage else ""
''')
    source = replace_once(source, '''                         "value":f"{details['supplier']} · {line['product']} · "
''', '''                         "value":f"{details['supplier']} · {line['product']} · {stage_detail}"
''')
    return replace_once(source, '''            field = item.get("field")
            if field and field not in {"PRODUTO","QTD","VALOR TOTAL","FRETE","FORNECEDOR"}:
''', '''            field = item.get("field")
            if field == "ETAPA" and state.get("require_provision_stage"):
                continue
            if field and field not in {"PRODUTO","QTD","VALOR TOTAL","FRETE","FORNECEDOR"}:
''')


def description_settlement(source):
    source = replace_once(source, '''    def _description_flow_config(self, state, base):
''', '''    @staticmethod
    def _settlement_flow_with_required_stage(base):
        steps = []
        fill_branch = next(step for step in base["steps"] if step["key"] == "preencher_filial_baixa")
        stage_missing = {"field": "ETAPA", "equals": ""}
        for step in base["steps"]:
            key = step["key"]
            if key == "preencher_filial_baixa":
                continue
            if key == "provisao_para_baixa":
                step = {**step, "copy_fields": [*step["copy_fields"], {"source_field": "ETAPA"}],
                        "source": {**step["source"], "fields": [*step["source"]["fields"], "ETAPA"]}}
            if key == "etapa_baixa":
                steps.append({**fill_branch, "edit_only": False,
                              "when": {"field": "FILIAL", "equals": ""}})
                step = {**step, "when": stage_missing, "editable": False}
            steps.append(step)
        summary_fields = [
            {key: value for key, value in row.items() if key != "when"} if row.get("field") == "ETAPA" else row
            for row in base["summary_fields"]
        ]
        return {**base, "steps": steps, "summary_fields": summary_fields}

    def _description_flow_config(self, state, base):
''')
    source = replace_once(source, '''            if key in {'submeter_lancamentos', 'resolver_idlancamentos_existente',
''', '''            if group.get('stage_per_line') and key in {'etapa_baixa', 'preencher_filial_baixa'}:
                if launch_phase or editing_launch:
                    step['when'] = {'field': '__description_hidden_step__', 'equals': 'SIM'}
                elif key == 'etapa_baixa':
                    step['prompt'] = f"QUAL É A ETAPA DA PROVISÃO {state['fields']['ID PROVISÃO']}?"
                continue
            if key in {'submeter_lancamentos', 'resolver_idlancamentos_existente',
''')
    source = replace_once(source, '''        if answer == 'SIM' and not _text(settings['ETAPA']):
            raise RuntimeError('Escolha a etapa comum antes de confirmar os lançamentos.')
''', '''        if group.get('stage_per_line'):
            stages = {_text(entry['fields'].get('ETAPA')) for entry in group['entries']}
            if '' in stages:
                raise RuntimeError('Selecione a etapa de cada provisão antes de confirmar a baixa.')
            settings['ETAPA'] = next(iter(stages)) if len(stages) == 1 else None
        elif answer == 'SIM' and not _text(settings['ETAPA']):
            raise RuntimeError('Escolha a etapa comum antes de confirmar os lançamentos.')
''')
    source = replace_once(source, '''            entry['answers']['etapa_baixa'] = settings.get('ETAPA')
            entry['fields']['ETAPA'] = settings.get('ETAPA')
''', '''            if not group.get('stage_per_line'):
                entry['answers']['etapa_baixa'] = settings.get('ETAPA')
                entry['fields']['ETAPA'] = settings.get('ETAPA')
''')
    source = replace_once(source, '''            'index': 0, 'entries': [], 'common': None, 'prepared': False,
''', '''            'index': 0, 'entries': [], 'common': None, 'prepared': False,
            'stage_per_line': bool(state.get('require_provision_stage')),
''')
    source = replace_once(source, '''                fields = {key: copy.deepcopy(value) for key, value in child.items()
                          if key in CHILD_FIELDS or key == 'TIPO DESPESA'}
''', '''                fields = {key: copy.deepcopy(value) for key, value in child.items()
                          if key in CHILD_FIELDS or key == 'TIPO DESPESA'
                          or (key == 'ETAPA' and group.get('stage_per_line'))}
''')
    source = replace_once(source, '''        state['fields']['ID PROVISÃO'] = _identity(child['Id'])
''', '''        if group.get('stage_per_line') and 'ETAPA' in child:
            state['fields']['ETAPA'] = child['ETAPA']
        state['fields']['ID PROVISÃO'] = _identity(child['Id'])
''')
    source = replace_once(source, '''                    if self._payment_settlement_blank_review_items(state):
                        self._send_text(state, f"PROVISÃO {state['fields']['ID PROVISÃO']} — CAMPOS EM BRANCO.")
''', '''                    if (self._payment_settlement_blank_review_items(state)
                            or (group.get('stage_per_line') and not _text(state['fields'].get('ETAPA')))):
                        self._send_text(state, f"PROVISÃO {state['fields']['ID PROVISÃO']} — CAMPOS EM BRANCO.")
''')
    source = replace_once(source, '''            for key in CHILD_FIELDS:
                if not _same(key, original.get(key), current.get(key)):
''', '''            fields_to_compare = (*CHILD_FIELDS, 'ETAPA') if group.get('stage_per_line') else CHILD_FIELDS
            for key in fields_to_compare:
                if not _same(key, original.get(key), current.get(key)):
''')
    source = replace_once(source, '''            if group.get('launch_settings'):
                self._description_sync_launch_settings(group)
                if group['launch_settings']['submeter_lancamentos'] == 'SIM':
''', '''            if group.get('stage_per_line') and any(not _text(entry['fields'].get('ETAPA')) for entry in group['entries']):
                raise RuntimeError('Selecione a etapa de cada provisão antes de confirmar a baixa.')
            if group.get('launch_settings'):
                self._description_sync_launch_settings(group)
                if group['launch_settings']['submeter_lancamentos'] == 'SIM':
''')
    source = replace_once(source, '''                    if not _text(group['launch_settings'].get('ETAPA')):
''', '''                    if not group.get('stage_per_line') and not _text(group['launch_settings'].get('ETAPA')):
''')
    source = replace_once(source, '''                    live, child_etag = self.sharepoint.get_item_fields_with_etag(int(item_id), CHILD_FIELDS, target_list=CHILD_LIST)
                    original = next(item for item in group['children'] if str(item['Id']) == item_id)
                    in_flight = journal.get('in_flight') or {}
                    unchanged = all(_same(key, live.get(key), original.get(key)) for key in CHILD_FIELDS)
''', '''                    child_fields = (*CHILD_FIELDS, 'ETAPA') if group.get('stage_per_line') else CHILD_FIELDS
                    live, child_etag = self.sharepoint.get_item_fields_with_etag(int(item_id), child_fields, target_list=CHILD_LIST)
                    original = next(item for item in group['children'] if str(item['Id']) == item_id)
                    in_flight = journal.get('in_flight') or {}
                    unchanged = all(_same(key, live.get(key), original.get(key)) for key in child_fields)
''')
    source = replace_once(source, '''                    for key, ref in (('IDPEDIDO', 'related_item'), ('IDLANCAMENTOS', 'launch_item')):
''', '''                    if group.get('stage_per_line') and entry['answers'].get('etapa_baixa'):
                        expected_update['ETAPA'] = child_state['fields']['ETAPA']
                    for key, ref in (('IDPEDIDO', 'related_item'), ('IDLANCAMENTOS', 'launch_item')):
''')
    return source


def apply(runtime, dda_module):
    worker = runtime / "worker"
    transforms = {
        "workflow.py": workflow,
        "payment_provision_flow.py": provision_flow,
        "provision_description_settlement.py": description_settlement,
    }
    changes = {name: transform((worker / name).read_text(encoding="utf-8"))
               for name, transform in transforms.items()}
    changes["dda_provision_start.py"] = dda_module.read_text(encoding="utf-8")
    for name, candidate in changes.items():
        compile(candidate, name, "exec")
    for name, candidate in changes.items():
        (worker / name).write_bytes(candidate.encode("utf-8"))


if __name__ == "__main__":
    apply(Path(sys.argv[1]), Path(sys.argv[2]))
