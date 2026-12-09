"""Apply the inline asset-item route to the shared chat backend."""
from pathlib import Path
import sys


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise RuntimeError('Source drift at ' + old.splitlines()[0])
    return source.replace(old, new, 1)


def financial_catalog_registration(data):
    source = data.decode('utf-8')
    source = replace_once(source,
        "CREATE_ID = 'financial_catalog_create'\n",
        "CREATE_ID = 'financial_catalog_create'\nASSET_ITEM_CREATE_ID = 'register_fixed_asset_item'\n")
    source = replace_once(source,
        "    source = step.get('source') or {}\n",
        """    source = step.get('source') or {}
    if (state.get('flow') == 'fixed_asset_registration'
            and step.get('key') == 'item_imobilizado'
            and step.get('kind') == 'selection'
            and source.get('type') == 'sharepoint_list'
            and source.get('list') == 'CADASTROIMOBILIZADO'
            and source.get('label_field') == source.get('value_field') == 'IMOBILIZADO'):
        child = engine.config['sharepoint'].get('fixed_asset_product_registration_flow', {})
        if child.get('target_list') == source['list']:
            return {'flow': 'fixed_asset_product_registration', 'label': 'Item imobilizado',
                    'label_field': 'IMOBILIZADO', 'value_field': 'IMOBILIZADO',
                    'first': True, 'control_id': ASSET_ITEM_CREATE_ID}
""")
    source = replace_once(source,
        """    if not any(str(o.get('id')) == CREATE_ID for o in terminals):
        control = {'id': CREATE_ID, 'title': '➕ CADASTRAR ' + info['label'].upper(),
""",
        """    control_id = info.get('control_id', CREATE_ID)
    if control_id == ASSET_ITEM_CREATE_ID:
        displayed['auto_select_single'] = False
    if not any(str(o.get('id')) == control_id for o in terminals):
        control = {'id': control_id, 'title': '➕ CADASTRAR ' + info['label'].upper(),
""")
    compile(source, 'financial_catalog_registration.py', 'exec')
    return source.encode('utf-8')


def workflow(data):
    source = data.decode('utf-8')
    source = replace_once(source,
        '            "fixed_asset_product_registration",\n',
        '            "fixed_asset_registration",\n            "fixed_asset_product_registration",\n')
    source = replace_once(source,
        '        # Delayed parent choices/searches must never become a new type name.\n',
        '''        if (state.get("flow") == "fixed_asset_product_registration"
                and (state.get("embedded_return") or {}).get("type") == financial_catalog.RETURN_TYPE):
            reply = str(event.get("reply_id") or "")
            stale_choice = reply == financial_catalog.ASSET_ITEM_CREATE_ID or reply.startswith("choice:item_imobilizado:")
            filter_control = reply in {"filter_query", "filter_clear", "refresh_options"} or self._is_option_next(reply)
            if stale_choice or (filter_control and (self._current_step(state) or {}).get("kind") != "selection"):
                self._mark_processed(state, event.get("message_id"))
                return self._resend_current_prompt(state, etag)
        # Delayed parent choices/searches must never become a new type name.
''')
    source = replace_once(source,
        '''        if (financial_catalog.catalog(self, state, step) or {}).get("product_expense_type"):
            step = financial_catalog.step_with_create(self, state, step)
        if (
            state.get("flow") == "construction_stage_demonstrative_create"
''',
        '''        catalog_info = financial_catalog.catalog(self, state, step) or {}
        if catalog_info.get("product_expense_type") or catalog_info.get("control_id") == financial_catalog.ASSET_ITEM_CREATE_ID:
            step = financial_catalog.step_with_create(self, state, step)
        if (
            state.get("flow") == "construction_stage_demonstrative_create"
''')
    source = replace_once(source,
        '''        # Refresh this binary question in sessions holding the old default menu.
''',
        '''        if (financial_catalog.catalog(self, state, step) or {}).get("control_id") == financial_catalog.ASSET_ITEM_CREATE_ID:
            step = financial_catalog.step_with_create(self, state, step)
            if state.get("options"):
                state["options"] = self._include_terminal_option(step, state["options"])
        # Refresh this binary question in sessions holding the old default menu.
''')
    source = replace_once(source,
        '''        options = copy.deepcopy(pagination.get("options") or [])
        options = document_batch.order_document_type_options(self, state, step, options)
''',
        '''        if (financial_catalog.catalog(self, state, step) or {}).get("control_id") == financial_catalog.ASSET_ITEM_CREATE_ID:
            step = financial_catalog.step_with_create(self, state, step)
            pagination["step"] = copy.deepcopy(step)
            state["options"] = self._include_terminal_option(step, state.get("options", []))
        options = copy.deepcopy(pagination.get("options") or [])
        options = document_batch.order_document_type_options(self, state, step, options)
''')
    compile(source, 'workflow.py', 'exec')
    return source.encode('utf-8')


if __name__ == '__main__':
    root = Path(sys.argv[1]) / 'worker'
    for transform in (workflow, financial_catalog_registration):
        path = root / (transform.__name__ + '.py')
        path.write_bytes(transform(path.read_bytes()))
