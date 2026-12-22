#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

exec 9>/tmp/energetica-whatsapp-deploy.lock
flock -n 9
exec 8>/run/lock/energetica-channel-bridge-deploy.lock
flock -n 8

if [[ "$1" == --apply || "$1" == --apply-update ]]; then
    source ./deployment_gate.sh
    trap diary_release_ingress EXIT
    diary_block_ingress
    diary_drain_requests
    export WHATSAPP_MCP_DRAINED=1
fi
exec_status=0
/opt/energetica-whatsapp/.venv/bin/python -B deploy.py "$@" || exec_status=$?
exit "$exec_status"
