#!/usr/bin/env bash
set -euo pipefail
umask 027
cd /opt/energetica-whatsapp
stage=$(dirname "$(readlink -f "$0")")
exec 9>>/run/lock/energetica-channel-bridge-deploy.lock
flock -w 20 9
unit=energetica-channel-bridge
svc=energetica-whatsapp
test "$(systemctl is-active "$unit")" = active
test ! -e nb_praticagem_chat.py
test ! -e nb_praticagem
test ! -e "$stage/before"
sha256sum -c "$stage/original.sha"
ping_app() {
    curl --max-time 4 -fsS http://127.0.0.1:8765/health | grep -q '"ok"'
}
ping_app
.venv/bin/python -B "$stage/integrar.py" channel_bridge.py "$stage/nova.py"
cmp "$stage/nova.py" "$stage/test_bridge.py"
cp -p channel_bridge.py "$stage/before"
install -m 640 -g "$svc" "$stage/nova.py" ".nb-bridge.$$.tmp"
install -m 640 -g "$svc" "$stage/nb_praticagem_chat.py" ".nb-chat.$$.tmp"
cp -a "$stage/nb_praticagem" ".nb-material.$$"
revert(){
    set +e
    if cmp -s channel_bridge.py "$stage/nova.py"; then
        cp -p "$stage/before" ".nb-undo.$$.tmp"
        mv -f ".nb-undo.$$.tmp" channel_bridge.py
        systemctl restart "$unit"
        echo "Ponte restaurada"
    fi
}
# Não substituir uma revisão concorrente ou interromper requisições ativas.
sha256sum -c "$stage/original.sha"
for tick in {1..25}; do
    if [ "$(ss -Htn state established 'sport = :8765' | wc -l)" = 0 ]; then break; fi
    sleep 1
done
test "$(ss -Htn state established 'sport = :8765' | wc -l)" = 0
sha256sum -c "$stage/original.sha"
test ! -e nb_praticagem_chat.py
test ! -e nb_praticagem
mv -T ".nb-material.$$" nb_praticagem
mv ".nb-chat.$$.tmp" nb_praticagem_chat.py
restorecon -R nb_praticagem_chat.py nb_praticagem ".nb-bridge.$$.tmp"
sudo -u "$svc" .venv/bin/python -B -c "from nb_praticagem_chat import bank; assert len(bank()) == 17000"
sha256sum -c "$stage/original.sha"
trap revert ERR
mv ".nb-bridge.$$.tmp" channel_bridge.py
restorecon channel_bridge.py
systemctl restart "$unit"
for ((i=0;i<22;i++)); do
    if ping_app 2>/dev/null; then break; fi
    sleep 1
done
ping_app
systemctl is-active --quiet "$unit"
cmp channel_bridge.py "$stage/test_bridge.py"
trap - ERR
sha256sum channel_bridge.py nb_praticagem_chat.py nb_praticagem/questoes.json
systemctl show "$unit" -p MainPID -p ActiveState
