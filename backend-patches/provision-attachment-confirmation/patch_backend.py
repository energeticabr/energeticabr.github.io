"""Apply the attachment confirmation fix to the active or mirror baseline."""
import sys
from pathlib import Path


def patch(source):
    newline = '\r\n' if b'\r\n' in source else '\n'
    text = source.decode('utf-8').replace('\r\n', '\n')

    def replace_once(body, before, after):
        if body.count(before) != 1:
            raise ValueError(f'Unexpected settlement attachment baseline: {before.splitlines()[0]}')
        return body.replace(before, after, 1)

    text = replace_once(text, '\ntry:\n    from .provision_attachment_sync', '''
import logging
from time import sleep

from requests.exceptions import ChunkedEncodingError, ConnectionError, HTTPError, Timeout

try:
    from .provision_attachment_sync''')
    text = replace_once(text, '\ndef _text(value):', '''
def _read_settlement(read, /, *args, allow_missing=False, **kwargs):
    """Retry transient SharePoint reads without replaying any mutation."""
    for attempt, delay in enumerate((0.35, 0.7, 1.4, None), start=1):
        try:
            return read(*args, **kwargs)
        except (ChunkedEncodingError, ConnectionError, HTTPError, Timeout) as error:
            response = getattr(error, 'response', None)
            status = response.status_code if response is not None else None
            retryable = (not isinstance(error, HTTPError) or status in {408, 429, 500, 502, 503, 504}
                         or (allow_missing and status == 404))
            if delay is not None and retryable:
                retry_after = response.headers.get('Retry-After', '') if response is not None else ''
                if not retry_after or (retry_after.isascii() and retry_after.isdigit() and len(retry_after) <= 2
                                       and int(retry_after) <= 4):
                    sleep(max(delay, int(retry_after or '0')))
                    continue
            logging.getLogger(__name__).warning(
                'settlement_attachment_read_failed phase=%s status=%s error=%s attempts=%s',
                read.__name__, status, type(error).__name__, attempt)
            raise


def _text(value):''')
    prefix, separator, body = text.partition('\ndef propagate(')
    if not separator:
        raise ValueError('Settlement propagator missing')
    body = body.replace('client.get_item_fields_with_etag(', '_read_settlement(client.get_item_fields_with_etag, ')
    body = body.replace('_read_settlement(client.get_item_fields_with_etag, \n',
                        '_read_settlement(\n                client.get_item_fields_with_etag,\n')
    body = replace_once(body,
        'if not _verified(client.verify_item(target, fields, [], target_list=kind)):',
        'if not _verified(_read_settlement(client.verify_item, target, fields, [], target_list=kind)):')
    for before, after in (
        ('store.names(CHILD, child)', '_read_settlement(store.names, CHILD, child)'),
        ('store.content(CHILD, child, name)', '_read_settlement(store.content, CHILD, child, name)'),
        ('{name: store.digest(kind, target, name) for name in sorted(store.names(kind, target))}',
         '{name: _read_settlement(store.digest, kind, target, name)\n'
         '                    for name in sorted(_read_settlement(store.names, kind, target))}'),
        ('store.digest(CHILD, child, original)', '_read_settlement(store.digest, CHILD, child, original)'),
    ):
        if before not in body:
            raise ValueError(f'Expected settlement read missing: {before}')
        body = body.replace(before, after)
    body = replace_once(body, '''        if not reused:
            try:
                client._ensure_attachment_local(target, name, content, target_list=kind)
            except Exception:
                # A lost POST response is success only when the bytes survived.
                if name not in store.names(kind, target) or store.digest(kind, target, name) != digest:
                    raise
        if store.digest(kind, target, name) != digest:''', '''        upload_error = None
        if not reused:
            try:
                client._ensure_attachment_local(target, name, content, target_list=kind)
            except Exception as error:
                upload_error = error
        try:
            # The name can appear in the listing before its bytes can be read.
            # Check the exact file even when the POST response was lost.
            stored_digest = _read_settlement(store.digest, kind, target, name, allow_missing=not reused)
        except Exception as confirmation_error:
            if upload_error is not None:
                raise upload_error from confirmation_error
            raise
        if stored_digest != digest:''')
    body = replace_once(body, 'if store.digest(kind, target, name) != digest:',
                        'if _read_settlement(store.digest, kind, target, name) != digest:')
    candidate = prefix + separator + body
    compile(candidate, 'payroll_row_attachments.py', 'exec')
    return candidate.replace('\n', newline).encode('utf-8')


if __name__ == '__main__':
    base, candidate = map(Path, sys.argv[1:])
    candidate.write_bytes(patch(base.read_bytes()))
