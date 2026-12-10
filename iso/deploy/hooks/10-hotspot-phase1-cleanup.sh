#!/usr/bin/env bash
# The hand-made phase-1 test hotspot used dispatcher 50-waypoint-hotspot-fw; 50-waypoint-hotspot replaces it.
# Moved into the update backup (not deleted).
old=/etc/NetworkManager/dispatcher.d/50-waypoint-hotspot-fw
if [[ -f $old && -f /etc/NetworkManager/dispatcher.d/50-waypoint-hotspot ]]; then
  mkdir -p "$BK/files/etc/NetworkManager/dispatcher.d" && mv "$old" "$BK/files/etc/NetworkManager/dispatcher.d/"
  echo "  moved old $old into $BK"
fi
# port 80 now belongs to nomad-portal (chain WAYPOINT-PORTAL); drop the old direct :80 -> :8080 redirect
while iptables -t nat -C PREROUTING -d 10.42.0.1/32 -i wlp3s0 -p tcp -m tcp --dport 80 -j REDIRECT --to-ports 8080 2>/dev/null; do
  iptables -t nat -D PREROUTING -d 10.42.0.1/32 -i wlp3s0 -p tcp -m tcp --dport 80 -j REDIRECT --to-ports 8080
done
