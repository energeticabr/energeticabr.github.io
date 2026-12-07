"""Allow manual amounts in the published recurring-payment WDL definition."""
from copy import deepcopy
import json
from pathlib import Path


def repair_definition(definition):
    result = deepcopy(definition)
    actions = result['actions']
    iteration = actions['For_each']
    source = "@outputs('Get_items')?['body/value']"
    if iteration['foreach'] not in (source, "@body('Recorrencias_com_valor')"):
        raise ValueError('Unexpected recurring-payment source; inspect before repair')
    validation = iteration['actions']['Valor_validado']
    expression = validation['inputs']
    zero_when_blank = "@if(empty(outputs('Valor_texto')),'0',"
    if not expression.startswith(zero_when_blank):
        if not expression.startswith('@') or "outputs('Valor_texto')" not in expression:
            raise ValueError('Unexpected amount validation; inspect before repair')
        validation['inputs'] = f"{zero_when_blank}{expression[1:]})"

    iteration['foreach'] = source
    iteration['runAfter'] = {'Get_items': ['Succeeded']}
    for name in ('Contas_aguardando_fatura', 'Recorrencias_aguardando_valor',
                 'Recorrencias_com_valor'):
        actions.pop(name, None)
    return result


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('input', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    original = json.loads(args.input.read_text(encoding='utf-8-sig'))
    args.output.write_text(json.dumps(repair_definition(original),ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
