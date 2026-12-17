#!/usr/bin/env bash
set -euo pipefail

# This runs inside the WARP network namespace and systemd mount namespace.
# Give WARP its own writable /etc so that atomic DNS replacements are private.
private=/run/energetico-warp-dns
mkdir -p "$private/upper" "$private/work"
mount --make-rprivate /
mount -t overlay overlay -o "lowerdir=/etc,upperdir=$private/upper,workdir=$private/work" /etc
test "$(findmnt -n -o FSTYPE --mountpoint /etc)" = overlay

# Before the tunnel opens, slirp provides DNS. Then WARP installs its own
# loopback resolvers in the private file.
umask 022
bootstrap=$(mktemp /etc/.warp-resolv.XXXXXXXX)
printf 'nameserver 10.0.2.3\noptions timeout:2 attempts:2\n' > "$bootstrap"
chmod 644 "$bootstrap"
mv -fT -- "$bootstrap" /etc/resolv.conf
exec /opt/energetico-cameras/yoosee-egress/warp-svc
