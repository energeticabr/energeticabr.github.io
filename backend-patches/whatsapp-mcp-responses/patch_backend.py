def patch_bridge(source: bytes) -> bytes:
    before = (b'    def handle(self, payload: dict) -> dict:\n'
              b'        with self.lock:\n'
              b'            self.messenger.reset()\n')
    after = (b'    def handle(self, payload: dict) -> dict:\n'
             b'        from whatsapp_mcp import route_whatsapp\n'
             b'        mcp_response = route_whatsapp(self, payload, normalize_channel_events)\n'
             b'        if mcp_response is not None:\n'
             b'            return mcp_response\n'
             b'        with self.lock:\n'
             b'            self.messenger.reset()\n')
    if source.count(before) != 1:
        raise RuntimeError('A estrutura do bridge ativo mudou.')
    result = source.replace(before, after, 1)
    compile(result, 'channel_bridge.py', 'exec')
    return result
