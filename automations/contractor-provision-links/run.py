"""Reconcile paid contractor provisions with the orders they generated."""
import argparse
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

PARENT = 'DESCRITIVOPROVISAO'
CHILD = 'PROVISÃO PGTOS'
ORDER = 'NOTASPENDENTES'
LAUNCH = 'LANCAMENTOS'
PARTIALS = 'DESCRICAOMEDICOES'
LINES = 'LINHASMEDICAO'
CONTRACTS = 'EMPREITEIRO'
CONTRACT = 'CONTRATOGLOBALMEDICAO'
PARTIAL = 'MEDICAOPARCIAL'
PARENT_FIELDS = ('FILIAL', CONTRACT, PARTIAL)
CHILD_FIELDS = ('DESCRITIVOPROVISAO', 'STATUS', 'PGTOAGENDADO', 'DATAPGTOEFETUADO', 'IDPEDIDO', 'IDLANCAMENTOS')
ORDER_FIELDS = ('FILIAL', CONTRACT, PARTIAL)
LAUNCH_FIELDS = ('AGRUPAR', 'CONTRATO', 'MEDICAOPARCIAL', 'IDPGTOAGENDADO', 'VINCULOEMPREITEIROS', 'Title')


def clean(value):
    return str(value or '').strip()


def identity(value):
    value = clean(value)
    return value if re.fullmatch(r'[1-9][0-9]{0,14}', value) else ''


def ids(value):
    return {part for part in re.split(r'[;,\s]+', clean(value)) if identity(part)}


def paid(row):
    return bool(row.get('DATAPGTOEFETUADO')) and (
        clean(row.get('PGTOAGENDADO')).upper() == 'PAGO'
        or clean(row.get('STATUS')).upper() in {'PAGO', 'PAGAMENTO EFETUADO'})


def same(row, changes):
    return all(clean(row.get(key)) == clean(value) for key, value in changes.items())


def validate_order(parent, contract, partial, order, launches, children, legacy):
    """Validate all references before writing the order or any launch."""
    contract_id, measurement_id = identity(parent[CONTRACT]), identity(parent[PARTIAL])
    branch = clean(parent['FILIAL']).upper()
    if (not branch or clean(contract.get('FILIAL')).upper() != branch
            or clean(order.get('FILIAL')).upper() != branch
            or identity(partial.get('NUMEROCONTRATO')) != contract_id):
        return False
    if clean(order.get(CONTRACT)) not in ('', contract_id) or clean(order.get(PARTIAL)) not in ('', measurement_id):
        return False
    expected = {identity(row['IDLANCAMENTOS']): identity(row['Id']) for row in children}
    if '' in expected or len(expected) != len(children) or len(launches) != len(expected):
        return False
    if {identity(row['Id']) for row in launches} != set(expected):
        return False
    return all(
        identity(row.get('IDPGTOAGENDADO')) == expected[identity(row['Id'])]
        and clean(row.get('CONTRATO')) in ('', '0', contract_id)
        and clean(row.get(PARTIAL)) in ('', measurement_id)
        and not clean(row.get('VINCULOEMPREITEIROS')).startswith('{')
        and clean(row.get('Title')).upper() == branch
        and not (legacy.get(identity(row['Id']), set()) - {contract_id})
        for row in launches
    )


def reconcile(store, apply=True):
    result = {'linkedDescriptives': 0, 'transferredOrders': 0, 'clearedDescriptives': 0, 'conflicts': [], 'errors': []}
    for parent in store.collection(PARENT, PARENT_FIELDS):
        contract_id, measurement_id = identity(parent.get(CONTRACT)), identity(parent.get(PARTIAL))
        if not contract_id or not measurement_id:
            continue
        result['linkedDescriptives'] += 1
        pid = identity(parent['Id'])
        try:
            children = store.collection(CHILD, CHILD_FIELDS, 'DESCRITIVOPROVISAO', pid)
            if not children:
                continue
            groups = {}
            for child in children:
                if paid(child) and identity(child.get('IDPEDIDO')) and identity(child.get('IDLANCAMENTOS')):
                    groups.setdefault(identity(child['IDPEDIDO']), []).append(child)
            if not groups:
                continue
            current, _ = store.read(PARENT, pid, PARENT_FIELDS)
            if not same(current, {CONTRACT: contract_id, PARTIAL: measurement_id}):
                continue
            contract, _ = store.read(CONTRACTS, contract_id, ('FILIAL',))
            partial, _ = store.read(PARTIALS, measurement_id, ('NUMEROCONTRATO',))
            legacy = store.legacy_links()
            confirmed = set()
            for order_id, rows in groups.items():
                order, order_version = store.read(ORDER, order_id, ORDER_FIELDS)
                launch_rows = store.collection(LAUNCH, LAUNCH_FIELDS, 'AGRUPAR', order_id)
                # Reread each launch with its own ETag before any write.
                launches = [(row['Id'], *store.read(LAUNCH, row['Id'], LAUNCH_FIELDS)) for row in launch_rows]
                for_id = [{**row, 'Id': lid} for lid, row, _ in launches]
                if not validate_order(current, contract, partial, order, for_id, rows, legacy):
                    result['conflicts'].append({'description': pid, 'order': order_id})
                    continue
                if any(identity(row.get('AGRUPAR')) != order_id for row in for_id):
                    continue
                if not apply:
                    continue
                store.patch(ORDER, order_id, order, order_version, {CONTRACT: contract_id, PARTIAL: measurement_id})
                for lid, launch, version in launches:
                    store.patch(LAUNCH, lid, launch, version, {PARTIAL: measurement_id})
                confirmed.update(identity(row['Id']) for row in rows)
                result['transferredOrders'] += 1
            # A partial settlement retains the parent until every child has a
            # confirmed order and launch. Reread the entire group before clearing.
            if apply and confirmed == {identity(row['Id']) for row in children}:
                fresh = store.collection(CHILD, CHILD_FIELDS, 'DESCRITIVOPROVISAO', pid)
                expected = {identity(row['Id']): (identity(row['IDPEDIDO']), identity(row['IDLANCAMENTOS'])) for row in children}
                if not all(paid(row) for row in fresh) or {
                    identity(row['Id']): (identity(row['IDPEDIDO']), identity(row['IDLANCAMENTOS'])) for row in fresh
                } != expected:
                    continue
                current, version = store.read(PARENT, pid, PARENT_FIELDS)
                if same(current, {CONTRACT: contract_id, PARTIAL: measurement_id}):
                    store.patch(PARENT, pid, current, version, {CONTRACT: '', PARTIAL: ''})
                    result['clearedDescriptives'] += 1
        except Exception as error:
            # A lost response, competing edit or transient failure leaves the
            # parent linked; the next run checks the confirmed state again.
            result['errors'].append({'description': pid, 'type': type(error).__name__})
    return result


class Store:
    def __init__(self, client):
        self.client = client

    def collection(self, title, fields, filter_field=None, value=None):
        endpoint = self.client._list_endpoint(title) + '/items'
        root = self.client.site_url.rstrip('/') + '/_api/'
        expected = urlsplit(root + endpoint)
        params = {'$select': ','.join(('Id', *fields)), '$top': 500, '$orderby': 'Id'}
        if filter_field:
            params['$filter'] = f"{filter_field} eq '{identity(value)}'"
        rows, seen, seen_ids = [], set(), set()
        for _ in range(1000):
            actual = urlsplit(endpoint if endpoint.startswith('https://') else root + endpoint)
            if (actual.scheme, actual.netloc, actual.path) != (expected.scheme, expected.netloc, expected.path) or endpoint in seen:
                raise ValueError('Paginação inválida')
            seen.add(endpoint)
            page = self.client._request('GET', endpoint, params=params)
            for row in page['value']:
                ident = identity(row.get('Id'))
                if not ident or ident in seen_ids:
                    raise ValueError('ID de coleção inválido ou repetido')
                seen_ids.add(ident)
                if not filter_field or identity(row.get(filter_field)) == identity(value):
                    rows.append(row)
            endpoint = page.get('odata.nextLink') or page.get('@odata.nextLink')
            if not endpoint:
                return rows
            params = None
        raise ValueError('Paginação incompleta')

    def read(self, title, item_id, fields):
        endpoint = f"{self.client._list_endpoint(title)}/items({identity(item_id)})"
        response = self.client._request('GET', endpoint, params={'$select': ','.join(('Id', *fields))}, _return_response=True)
        row = response.json()
        etag = response.headers.get('ETag') or row.get('@odata.etag') or row.get('odata.etag')
        if identity(row.get('Id')) != identity(item_id) or not re.fullmatch(r'(?:W/)?"[^"\r\n*]+"', etag or ''):
            raise ValueError('Identidade ou versão não confirmada')
        return row, etag

    def patch(self, title, item_id, current, etag, fields):
        if same(current, fields):
            return
        allowed = {PARENT: {CONTRACT, PARTIAL}, ORDER: {CONTRACT, PARTIAL}, LAUNCH: {PARTIAL}}
        if set(fields) - allowed.get(title, set()):
            raise ValueError('Escrita fora do escopo')
        self.client._request('POST', f"{self.client._list_endpoint(title)}/items({identity(item_id)})",
                             json=fields, headers={'IF-MATCH': etag, 'X-HTTP-Method': 'MERGE',
                                                   'Content-Type': 'application/json;odata=nometadata'})
        actual, _ = self.read(title, item_id, tuple(fields))
        if not same(actual, fields):
            raise ValueError('Gravação não confirmada')

    def legacy_links(self):
        links = {}
        for title, field in ((LINES, 'IDPGTO'), (PARTIALS, 'IDLANCAMENTO')):
            for row in self.collection(title, (field, 'NUMEROCONTRATO')):
                for launch in ids(row.get(field)):
                    links.setdefault(launch, set()).update(ids(row.get('NUMEROCONTRATO')))
        return links

    def initialize(self):
        endpoint = self.client._list_endpoint(PARENT) + '/fields'
        def fields():
            return {row['InternalName']: row for row in self.client._request(
                'GET', endpoint, params={'$select': 'InternalName,TypeAsString,ReadOnlyField', '$top': 500})['value']}
        current = fields()
        for name in (CONTRACT, PARTIAL):
            if name not in current:
                schema = f'<Field Type="Text" Name="{name}" StaticName="{name}" DisplayName="{name}" MaxLength="255" />'
                self.client._request('POST', endpoint + '/createfieldasxml',
                                     json={'parameters': {'SchemaXml': schema, 'Options': 0}},
                                     headers={'Content-Type': 'application/json;odata=nometadata'})
                current = fields()
            if current.get(name, {}).get('TypeAsString') != 'Text' or current[name].get('ReadOnlyField'):
                raise ValueError(f'Campo {name} incompatível')


def existing_client():
    sys.path[:0] = ['/opt/energetica-whatsapp', '/opt/energetica-whatsapp/worker']
    from local_app import load_env
    from clients import SharePointClient
    load_env(Path('/etc/energetica-whatsapp.env'))
    return SharePointClient(os.environ['SHAREPOINT_HOST'], os.environ['SHAREPOINT_SITE_PATH'],
                            os.environ['ENTRA_TENANT_ID'], os.environ['ENTRA_CLIENT_ID'],
                            Path(os.environ['ENTRA_PRIVATE_KEY_FILE']).read_text(),
                            Path(os.environ['ENTRA_CERTIFICATE_FILE']).read_text(), PARENT)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--initialize', action='store_true')
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    store = Store(existing_client())
    if args.initialize:
        store.initialize()
    result = reconcile(store, args.apply)
    print(json.dumps(result, ensure_ascii=False))
    if result['errors']:
        sys.exit(1)


if __name__ == '__main__':
    main()
