from workflow import WorkflowEngine, filter_options
from unittest.mock import Mock

engine = WorkflowEngine.__new__(WorkflowEngine)
engine.sharepoint = Mock()
engine._launch_measurement_contract_matches = lambda values, fields: True
engine.sharepoint.get_options.side_effect = [
    [{"id": "237"}],
    [{"id": "104", "source_values": {"NUMEROCONTRATO": "237", "STATUS": "ATIVO",
                                      "OBSERVACAO": "  Pilar\n bloco A "}},
     {"id": "103", "source_values": {"NUMEROCONTRATO": "237", "STATUS": "ATIVO"}},
     {"id": "102", "source_values": {"NUMEROCONTRATO": "237", "STATUS": "ATIVO",
                                      "DATA FIM": "2026-12-01"}}],
]
options = engine._launch_direct_measurement_options({"item_id": 4152})
assert "OBSERVACAO" in engine.sharepoint.get_options.call_args.args[0]["source"]["fields"]
assert [item["title"] for item in options] == ["237 - 104 (Pilar bloco A)", "237 - 103"]
assert filter_options("pilar", options) == options[:1]
assert options[0]["value"] == options[0]["id"] == "104"
assert options[0]["contract_id"] == 237
print("OK")

