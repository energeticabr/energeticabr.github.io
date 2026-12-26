"""Gera a alteração mínima a partir do channel_bridge.py ativo."""
from pathlib import Path
import sys

HOOK = """                if action == "nb_praticagem_duvida":
                    from nb_praticagem_chat import handle_portal as ask_practice
                    status, result = ask_practice(identity, body, self.portal_authenticator.allowed_emails)
                    return self._send_json(status, result, cors_origin=origin)
"""
ANCHOR = '                action = str(body.get("action") or "").strip().casefold()\n'


def patch(source):
    if HOOK in source:
        return source
    if "nb_praticagem_duvida" in source:
        raise ValueError("Ação já registrada por outra versão.")
    index = source.index('        if path == "/portal/chat":\n', source.index('    def do_POST(self):'))
    before, block = source[:index], source[index:]
    index = block.index(ANCHOR) + len(ANCHOR)
    if not (block.index('identity = self._portal_identity()') < block.index('body = json.loads') < index
            and block[index:index+470].find('diary_evidence_pending') >= 0):
        raise ValueError("Fluxo autenticado mudou.")
    return before + block[:index] + HOOK + block[index:]


if __name__ == "__main__":
    Path(sys.argv[2]).write_text(patch(Path(sys.argv[1]).read_text(encoding="utf-8")),encoding="utf-8")
