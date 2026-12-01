"""Classify a Microsoft Graph 401 before the portal runs any chat action."""

import argparse
from pathlib import Path


def patch_bridge(source):
    changes = (
        (
            "\n\nclass PortalMicrosoftAuthenticator:",
            "\n\nclass MicrosoftTokenRejected(PermissionError):\n"
            "    pass\n"
            "\n\nclass PortalMicrosoftAuthenticator:",
        ),
        (
            """        profile = self.request_json(
            graph_url,
            {"Authorization": f"Bearer {token.strip()}", "Accept": "application/json"},
            self.timeout,
        )
""",
            """        try:
            profile = self.request_json(
                graph_url,
                {"Authorization": f"Bearer {token.strip()}", "Accept": "application/json"},
                self.timeout,
            )
        except HTTPError as exc:
            if exc.code != 401:
                raise
            exc.close()
            raise MicrosoftTokenRejected("A sessão Microsoft precisa ser renovada.") from None
""",
        ),
        (
            """            except PermissionError as exc:
                return self._send_json(401, {"error": str(exc)}, cors_origin=origin)
            except (OSError, RuntimeError, ValueError) as exc:
                log("portal_channel_failed", error=str(exc))
""",
            """            except MicrosoftTokenRejected as exc:
                return self._send_json(401, {
                    "error": str(exc), "code": "microsoft_token_rejected",
                }, cors_origin=origin)
            except PermissionError as exc:
                return self._send_json(401, {"error": str(exc)}, cors_origin=origin)
            except (OSError, RuntimeError, ValueError) as exc:
                log("portal_channel_failed", error=str(exc))
""",
        ),
    )
    if 'class MicrosoftTokenRejected' in source:
        if all(source.count(updated) == 1 for _, updated in changes):
            return source
        raise ValueError("Microsoft token rejection patch is only partially installed")
    for original, updated in changes:
        if source.count(original) != 1:
            raise ValueError(f"Expected exactly one bridge anchor: {original.strip().splitlines()[0]}")
        source = source.replace(original, updated, 1)
    return source


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.source.resolve() == args.output.resolve() or args.output.exists():
        parser.error("provide a new file for the patched bridge")
    candidate = patch_bridge(args.source.read_bytes().decode("utf-8"))
    compile(candidate, str(args.source), "exec")
    args.output.write_bytes(candidate.encode("utf-8"))
