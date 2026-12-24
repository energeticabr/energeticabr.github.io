"""MCP registration contract for the Energético plugin.

The existing plugin host must call the supplied authenticated bridge function
with the same Microsoft session/authorization used for launch_gallery/activity.
No credentials, HTTP host, or substitute authentication belong here.
"""
from mcp_launch_reports import _validate

DATE = {"type": "string", "format": "date", "description": "Data civil no formato AAAA-MM-DD"}
PAGE = {"type": "integer", "minimum": 1, "description": "Página de grupos (resumo sempre integral)"}
TEXT = {"type": "string", "minLength": 1, "maxLength": 256}
COMMON = {"inicio": DATE, "fim": DATE, "pagina": PAGE}

DEFINITIONS = (
    (
        "comparar_precos_fornecedores", "prices",
        "Compara preços históricos registrados do mesmo produto cadastrado, por fornecedor e unidade. Inclui mínimo, máximo, média ponderada sem frete, quantidade, valor total com frete e IDs das últimas compras. Não compara unidades diferentes nem cotações externas.",
        {"produto": {**TEXT, "description": "Nome exato do produto cadastrado"},
         "obra": {**TEXT, "description": "Nome exato da filial, opcional"},
         "unidade": {**TEXT, "description": "Unidade de compra exata, opcional"}},
        ["produto"], {"produto": "product", "obra": "branch", "unidade": "unit"},
    ),
    (
        "totalizar_pagamentos_contrato", "contract_payments",
        "Soma pagamentos efetuados de custo/despesa vinculados diretamente ao ID de contrato, separando fornecedor e medição. Usa a data de pagamento efetivo. Não calcula retenções, saldo contratual ou pagamentos sem vínculo.",
        {"id_contrato": {"type": "integer", "minimum": 1, "maximum": 2147483647,
                         "description": "ID do contrato (EMPREITEIRO)"}},
        ["id_contrato"], {"id_contrato": "contract"},
    ),
    (
        "consolidar_custos_obra", "project_costs",
        "Consolida lançamentos de custo da filial por etapa, com total registrado, pago e sem data de pagamento. Período selecionado pela data do lançamento. Não inclui receitas, despesas ou provisões externas.",
        {"obra": {**TEXT, "description": "Nome exato da filial cadastrada"}},
        ["obra"], {"obra": "branch"},
    ),
)

MCP_TOOLS = [
    {"name": name, "description": description, "inputSchema": {
        "type": "object", "properties": {**specific, **COMMON}, "required": required,
        "additionalProperties": False},
     "annotations": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False}}
    for name, _, description, specific, required, _ in DEFINITIONS
]


def dispatch_read_tool(name, arguments, call_authenticated_bridge):
    """The host supplies its existing authenticated launch_gallery transport."""
    by_name = {entry[0]: entry for entry in DEFINITIONS}
    if name not in by_name or not isinstance(arguments, dict):
        raise ValueError("Ferramenta ou parâmetros inválidos.")
    _, mode, _, _, required, keys = by_name[name]
    mapping = {**keys, "inicio": "start", "fim": "end", "pagina": "page"}
    if set(required) - arguments.keys() or set(arguments) - mapping.keys():
        raise ValueError("Parâmetros inválidos.")
    # The public MCP contract defines a numeric contract ID.
    if "id_contrato" in arguments and type(arguments["id_contrato"]) is not int:
        raise ValueError("O ID do contrato deve ser inteiro.")
    payload = {"kind": mode, **{mapping[key]: value for key, value in arguments.items()}}
    _validate(payload)
    return call_authenticated_bridge("launch_gallery", "report", payload)
