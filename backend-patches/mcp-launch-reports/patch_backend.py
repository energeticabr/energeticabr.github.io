"""Extend the existing authenticated launch_gallery activity dispatch."""


def patch_bridge(source: bytes) -> bytes:
    pairs = (
        (
            b'            "snapshot", "detail", "schema", "update", "delete", "payment", "measurement", "activity",\n',
            b'            "snapshot", "detail", "schema", "update", "delete", "payment", "measurement", "activity", "report",\n',
        ),
        (
            b'                result = read_activity(service, identity, payload)\n'
            b'            else:\n'
            b'                result = service.handle(operation, payload)\n',
            b'                result = read_activity(service, identity, payload)\n'
            b'            elif operation == "report":\n'
            b'                from mcp_launch_reports import read_report\n'
            b'                result = read_report(service, payload)\n'
            b'            else:\n'
            b'                result = service.handle(operation, payload)\n',
        ),
    )
    for before, after in pairs:
        if source.count(before) != 1:
            raise RuntimeError("O bridge ativo mudou. Reconcilie antes de implantar.")
        source = source.replace(before, after, 1)
    compile(source, "channel_bridge.py", "exec")
    return source
