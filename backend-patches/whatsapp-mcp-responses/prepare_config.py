"""Install the owner-specific runtime credentials from hidden input on the VM."""

import getpass
import grp
import json
import os
from pathlib import Path


TARGET = Path('/etc/energetica-codex/whatsapp-mcp.json')


def main():
    credentials = json.loads(getpass.getpass('Credenciais do serviço MCP: '))
    if set(credentials) != {'site_token', 'mcp_token'} or not all(
            isinstance(value, str) and len(value) >= 32 for value in credentials.values()):
        raise ValueError('Credenciais inválidas')
    allowed = next(line.partition('=')[2].strip() for line in
                   Path('/etc/energetica-whatsapp.env').read_text().splitlines()
                   if line.startswith('ALLOWED_SENDER_IDS='))
    sender_ids = [value.strip() for value in allowed.split(',') if value.strip()]
    # The currently authorized WhatsApp owner has two Brazilian phone aliases.
    # Do not inherit an unrelated new sender from a future allowlist change.
    if (len(sender_ids) != 2 or not all(value.isdigit() for value in sender_ids)
            or sender_ids[0][-8:] != sender_ids[1][-8:] or {len(value) for value in sender_ids} != {12, 13}):
        raise RuntimeError('A lista de remetentes mudou; confira o proprietário do WhatsApp.')
    credentials['sender_ids'] = sender_ids
    fd = os.open(TARGET, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o640)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as stream:
            os.fchown(stream.fileno(), 0, grp.getgrnam('energetica-whatsapp').gr_gid)
            os.fchmod(stream.fileno(), 0o640)
            json.dump(credentials, stream)
            stream.flush()
            os.fsync(stream.fileno())
    except Exception:
        TARGET.unlink(missing_ok=True)
        raise
    print('Configuração protegida instalada para as duas variantes do mesmo remetente.')


if __name__ == '__main__':
    main()
