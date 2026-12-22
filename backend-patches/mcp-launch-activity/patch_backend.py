"""Add one authenticated gallery read operation to the private bridge."""


def patch_bridge(source: bytes) -> bytes:
    pairs = (
        (
            b'            "snapshot", "detail", "schema", "update", "delete", "payment", "measurement",\n'
            b'            "attachment", "attachment_add", "attachment_delete", "signature",\n',
            b'            "snapshot", "detail", "schema", "update", "delete", "payment", "measurement", "activity",\n'
            b'            "attachment", "attachment_add", "attachment_delete", "signature",\n',
        ),
        (
            b'            result = LaunchGalleryService(self.engine).handle(operation, payload)\n',
            b'            service = LaunchGalleryService(self.engine)\n'
            b'            if operation == "activity":\n'
            b'                from mcp_launch_activity import read_activity\n'
            b'                result = read_activity(service, identity, payload)\n'
            b'            else:\n'
            b'                result = service.handle(operation, payload)\n',
        ),
    )
    for before, after in pairs:
        if source.count(before) != 1:
            raise RuntimeError("A estrutura do bridge ativo mudou; reconcilie antes de implantar.")
        source = source.replace(before, after, 1)
    compile(source, 'channel_bridge.py', 'exec')
    return source
