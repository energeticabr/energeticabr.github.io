"""Give the portal chat a retryable status when Microsoft identity is unavailable."""
import sys
from pathlib import Path


def patch(source):
    newline = '\r\n' if b'\r\n' in source else '\n'
    text = source.decode('utf-8').replace('\r\n', '\n')
    changes = (
        ('from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer',
         'from http.client import IncompleteRead\nfrom http.server import BaseHTTPRequestHandler, ThreadingHTTPServer'),
        ('from pathlib import Path\nfrom zoneinfo import ZoneInfo\nfrom urllib.error import HTTPError\n',
         'from pathlib import Path\nfrom socket import timeout as SocketTimeout\nfrom zoneinfo import ZoneInfo\n'
         'from urllib.error import HTTPError, URLError\n'),
        ('''            try:
                identity = self._portal_identity()
                body = json.loads(self.rfile.read(length) or b"{}")
                action = str(body.get("action") or "").strip().casefold()
                # Older NB builds send this preflight before resuming their own session.
''', '''            try:
                try:
                    identity = self._portal_identity()
                except (URLError, TimeoutError, SocketTimeout, ConnectionError, IncompleteRead) as exc:
                    upstream_status = exc.code if isinstance(exc, HTTPError) else None
                    if isinstance(exc, HTTPError):
                        if upstream_status not in {408, 429, 500, 502, 503, 504}:
                            raise
                        exc.close()
                    log("portal_microsoft_identity_unavailable",
                        error_type=type(exc).__name__, upstream_status=upstream_status)
                    return self._send_json(503, {
                        "error": "A verificação da sessão Microsoft está temporariamente indisponível.",
                        "code": "microsoft_identity_unavailable",
                    }, cors_origin=origin)
                body = json.loads(self.rfile.read(length) or b"{}")
                action = str(body.get("action") or "").strip().casefold()
                # Older NB builds send this preflight before resuming their own session.
'''),
    )
    for before, after in changes:
        if text.count(before) != 1:
            raise ValueError(f'Expected exactly one portal bridge anchor: {before.strip().splitlines()[0]}')
        text = text.replace(before, after, 1)
    compile(text, 'channel_bridge.py', 'exec')
    return text.replace('\n', newline).encode('utf-8')


if __name__ == '__main__':
    base, candidate = map(Path, sys.argv[1:])
    payload = patch(base.read_bytes())
    with candidate.open('xb') as output:
        output.write(payload)
