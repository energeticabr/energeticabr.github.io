"""Build the independent daily SharePoint audit for recurring provisions."""

import json
from pathlib import Path


RECIPIENT = 'bernardonotini@energeticabr.com'
DISPLAY_NAME = 'PROVISÕES RECORRENTES - alerta de cadastro'
SITE = 'https://energeticaltda-my.sharepoint.com/personal/bernardonotini_energeticabr_com'
WRITER_URL = (
    'https://make.powerautomate.com/environments/200b8072-cebe-e4d7-b154-640eab964ee5'
    '/flows/637c9b22-f0b0-41cd-99cd-5998f16942ac/details'
)
RECURRENCES = "_api/web/lists(guid'1fb01079-31c0-4cb9-bf5a-659a3a6ccdad')/items"
PROVISIONS = "_api/web/lists(guid'6e5c235e-797a-4a86-8c05-25e0ab6ad870')/items"
TIME_ZONE = 'E. South America Standard Time'
FAILURE = ('Failed', 'TimedOut')


def after(action, *states):
    return {action: list(states or ('Succeeded',))}


def compose(inputs, after_actions=None):
    return {'type': 'Compose', 'runAfter': after_actions or {}, 'inputs': inputs}


def connector(api, operation, parameters, after_actions):
    name = f'shared_{api}'
    return {
        'type': 'OpenApiConnection',
        'runAfter': after_actions,
        'inputs': {
            'host': {'apiId': f'/providers/Microsoft.PowerApps/apis/{name}',
                     'connectionName': name, 'operationId': operation},
            'parameters': parameters,
            'authentication': "@parameters('$authentication')",
        },
    }


def sharepoint_get(uri):
    return connector('sharepointonline', 'HttpRequest', {
        'dataset': SITE,
        'parameters/method': 'GET',
        'parameters/uri': uri,
        'parameters/headers': {'Accept': 'application/json;odata=nometadata'},
    }, {})


def require_complete_page(action):
    body = f"body('{action}')"
    # A partial or invalid payload cannot establish that an occurrence is absent.
    return compose(
        f"@if(and(not(equals({body}?['value'],null)),"
        f"empty({body}?['odata.nextLink']),empty({body}?['@odata.nextLink'])),"
        "true,int('LEITURA_INCOMPLETA'))",
        after(action),
    )


def condition(expression, yes, after_actions=None, no=None):
    action = {'type': 'If', 'runAfter': after_actions or {},
              'expression': expression, 'actions': yes}
    if no:
        action['else'] = {'actions': no}
    return action


def append_alert(reason, *, action_after=None, for_occurrence=True):
    row = "items('Conferir_cada_ocorrencia')"
    values = {
        'Recorrência': f"@string({row}?['Id'])",
        'Fornecedor': f"@coalesce({row}?['FORNECEDOR'],'')",
        'Filial': f"@coalesce({row}?['FILIAL'],'')",
        'Imóvel': f"@coalesce({row}?['IMOVEL'],'')",
        'Data prevista': f"@if(empty({row}?['DATAFIM']),'—',formatDateTime({row}?['DATAFIM'],'dd/MM/yyyy'))",
        'Ocorrência': reason,
    } if for_occurrence else {
        'Recorrência': '—', 'Fornecedor': '—', 'Filial': '—',
        'Imóvel': '—', 'Data prevista': '—', 'Ocorrência': reason,
    }
    return {'type': 'AppendToArrayVariable', 'runAfter': action_after or {},
            'inputs': {'name': 'Alertas', 'value': values}}


def occurrence_actions():
    row = "items('Conferir_cada_ocorrencia')"
    read_provisions = sharepoint_get(
        f"{PROVISIONS}?$select=Id,DATA,IDRECORRENCIA&$top=5000"
        f"&$filter=IDRECORRENCIA eq '@{{{row}?['Id']}}'"
    )
    checks = {
        'Ler_provisoes': read_provisions,
        'Validar_leitura_de_provisoes': require_complete_page('Ler_provisoes'),
        'Provisoes_da_data': {
            'type': 'Query', 'runAfter': after('Validar_leitura_de_provisoes'),
            'inputs': {
                'from': "@body('Ler_provisoes')?['value']",
                'where': f"@startsWith(string(item()?['DATA']),formatDateTime({row}?['DATAFIM'],'yyyy-MM-dd'))",
            },
        },
        'Se_falta_provisao': condition(
            {'equals': ["@length(body('Provisoes_da_data'))", 0]},
            {'Registrar_ausencia': append_alert(
                'Provisão esperada às 09h45 e ainda não localizada até a conferência.')},
            after('Provisoes_da_data'),
        ),
    }
    return {
        'Consultar_ocorrencia': {
            'type': 'Scope', 'runAfter': {},
            'actions': {'Se_tem_data': condition(
                {'not': {'equals': [f"@empty({row}?['DATAFIM'])", True]}},
                checks,
                no={'Registrar_data_ausente': append_alert(
                    'A recorrência está ativa, mas está sem data prevista de cadastro.')},
            )},
        },
        'Registrar_falha_da_ocorrencia': append_alert(
            'A leitura da provisão falhou. O cadastro desta ocorrência não pôde ser confirmado.',
            action_after=after('Consultar_ocorrencia', *FAILURE),
        ),
    }


def monitor_actions():
    read_recurrences = sharepoint_get(
        f"{RECURRENCES}?$select=Id,DATAFIM,RECORRENCIA,RECORRENCIADIAS,FORNECEDOR,FILIAL,IMOVEL"
        "&$top=5000&$filter=STATUS eq 'ATIVO'"
    )
    read_recurrences['runAfter'] = after('Limite_da_rotina')
    return {
        'Dia_em_Brasilia': compose(f"@convertFromUtc(utcNow(),'{TIME_ZONE}','yyyy-MM-dd')"),
        # The writer starts at 13:00 UTC and selects due dates through that instant + 31 days.
        'Limite_da_rotina': compose(
            "@addDays(concat(outputs('Dia_em_Brasilia'),'T13:00:00Z'),31)",
            after('Dia_em_Brasilia'),
        ),
        'Ler_recorrencias': read_recurrences,
        'Validar_leitura': require_complete_page('Ler_recorrencias'),
        'Ocorrencias_esperadas': {
            'type': 'Query', 'runAfter': after('Validar_leitura'),
            'inputs': {
                'from': "@body('Ler_recorrencias')?['value']",
                'where': (
                    "@and(or(not(empty(item()?['RECORRENCIA'])),"
                    "not(empty(string(item()?['RECORRENCIADIAS'])))),"
                    "or(empty(item()?['DATAFIM']),"
                    "lessOrEquals(ticks(coalesce(item()?['DATAFIM'],'9999-12-31T00:00:00Z')),"
                    "ticks(outputs('Limite_da_rotina')))))"
                ),
            },
        },
        'Aguardar_rotina': {
            'type': 'Wait', 'runAfter': after('Ocorrencias_esperadas'),
            'inputs': {'until': {'timestamp': (
                f"@convertToUtc(concat(outputs('Dia_em_Brasilia'),'T11:00:00'),"
                f"'{TIME_ZONE}','yyyy-MM-ddTHH:mm:ssZ')"
            )}},
        },
        'Conferir_cada_ocorrencia': {
            'type': 'Foreach', 'runAfter': after('Aguardar_rotina'),
            'foreach': "@body('Ocorrencias_esperadas')", 'operationOptions': 'Sequential',
            'actions': occurrence_actions(),
        },
    }


def build_definition():
    mail = connector('office365', 'SendEmailV2', {
        'emailMessage/To': RECIPIENT,
        'emailMessage/Subject': '[Energética] Provisões recorrentes com cadastro pendente',
        'emailMessage/Body': (
            "<p>A conferência diária das 11h encontrou as ocorrências abaixo.</p>"
            "@{body('Tabela_de_alertas')}"
            f"<p><a href='{WRITER_URL}'>Abrir o fluxo PAGAMENTO RECORRENTE</a></p>"
            f"<p><a href='{SITE}/Lists/LOCACOES/AllItems.aspx'>Abrir os cadastros recorrentes</a></p>"
        ),
    }, after('Tabela_de_alertas'))
    mail['inputs']['retryPolicy'] = {'type': 'exponential', 'count': 3, 'interval': 'PT30S'}
    return {
        '$schema': 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#',
        'contentVersion': '1.0.0.0',
        'parameters': {
            '$authentication': {'defaultValue': {}, 'type': 'SecureObject'},
            '$connections': {'defaultValue': {}, 'type': 'Object'},
        },
        'triggers': {'Diario': {
            'type': 'Recurrence',
            'recurrence': {
                'frequency': 'Day', 'interval': 1, 'timeZone': TIME_ZONE,
                'startTime': '2026-12-07T09:45:00', 'schedule': {'hours': [9], 'minutes': [45]},
            },
            'runtimeConfiguration': {'concurrency': {'runs': 1}},
        }},
        'actions': {
            'Iniciar_alertas': {'type': 'InitializeVariable', 'runAfter': {},
                               'inputs': {'variables': [{'name': 'Alertas', 'type': 'array', 'value': []}]}},
            'Conferir_provisoes': {'type': 'Scope', 'runAfter': after('Iniciar_alertas'),
                                  'actions': monitor_actions()},
            'Registrar_falha_geral': append_alert(
                'A conferência diária falhou ou ficou incompleta. Há cadastros cujo resultado é desconhecido.',
                action_after=after('Conferir_provisoes', *FAILURE), for_occurrence=False,
            ),
            'Enviar_se_houver_alertas': condition(
                {'greater': ["@length(variables('Alertas'))", 0]},
                {
                    'Tabela_de_alertas': {'type': 'Table', 'runAfter': {},
                                          'inputs': {'format': 'HTML', 'from': "@variables('Alertas')"}},
                    'Enviar_email': mail,
                },
                after('Registrar_falha_geral', 'Succeeded', 'Skipped'),
            ),
        },
    }


if __name__ == '__main__':
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    args.output.write_text(json.dumps(build_definition(), ensure_ascii=False, indent=2) + '\n',
                           encoding='utf-8')
