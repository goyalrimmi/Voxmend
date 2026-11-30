#!/usr/bin/env bash
# End-to-end check of the Voxmend ops stack (Puppet + Nagios).
#
#   infra/scripts/smoke-test.sh
#
# 1. The three ops containers are running.
# 2. Puppet Server answers, and the node has applied its catalog without
#    failures (waits for the first run on a fresh stack).
# 3. Nagios has a valid configuration and its web UI answers.
# 4. Forces a fresh run of every Nagios check, waits for the results and
#    prints them. Any check that is not OK fails the test.
#
# Exit status: 0 when everything passed, 1 otherwise.
# SMOKE_TIMEOUT (seconds, default 300) bounds each wait.
set -uo pipefail

INFRA_DIR="$(cd "$(dirname "$0")/.." && pwd)"
if [ -f "$INFRA_DIR/.env" ]; then
    set -a
    # shellcheck disable=SC1091
    . "$INFRA_DIR/.env"
    set +a
fi

NAGIOS_HTTP_PORT="${NAGIOS_HTTP_PORT:-8090}"
NAGIOSADMIN_USER="${NAGIOSADMIN_USER:-nagiosadmin}"
NAGIOSADMIN_PASS="${NAGIOSADMIN_PASS:-nagios}"
PUPPETSERVER_PORT="${PUPPETSERVER_PORT:-8141}"
NRPE_PORT="${NRPE_PORT:-5667}"
TIMEOUT="${SMOKE_TIMEOUT:-300}"

NAGIOS=voxmend-nagios
NODE=voxmend-node
PUPPETSERVER=voxmend-puppetserver

if [ -t 1 ]; then
    GREEN=$'\e[32m' RED=$'\e[31m' YELLOW=$'\e[33m' BOLD=$'\e[1m' RESET=$'\e[0m'
else
    GREEN='' RED='' YELLOW='' BOLD='' RESET=''
fi

failures=0
pass() { echo "  ${GREEN}PASS${RESET} $*"; }
fail() { echo "  ${RED}FAIL${RESET} $*"; failures=$((failures + 1)); }
section() { echo; echo "${BOLD}$*${RESET}"; }

# Polls "$@" every 5 s until it succeeds or TIMEOUT runs out.
wait_for() {
    local deadline=$((SECONDS + TIMEOUT))
    until "$@" >/dev/null 2>&1; do
        [ "$SECONDS" -ge "$deadline" ] && return 1
        sleep 5
    done
}

# ---------------------------------------------------------------------------
section "Containers"

containers_ok=1
for name in "$PUPPETSERVER" "$NODE" "$NAGIOS"; do
    state=$(docker inspect -f '{{.State.Status}}' "$name" 2>/dev/null)
    if [ "$state" = running ]; then
        pass "$name is running"
    else
        fail "$name is ${state:-missing} (docker compose -f infra/docker-compose.yml up -d --build)"
        containers_ok=0
    fi
done

if [ "$containers_ok" -eq 0 ]; then
    echo
    echo "${RED}Ops stack is not up; skipping the remaining checks.${RESET}"
    exit 1
fi

# ---------------------------------------------------------------------------
section "Puppet"

puppetserver_running() {
    [ "$(curl -sk --max-time 5 "https://localhost:${PUPPETSERVER_PORT}/status/v1/simple")" = running ]
}
if wait_for puppetserver_running; then
    pass "Puppet Server answers on port ${PUPPETSERVER_PORT}"
else
    fail "Puppet Server did not report 'running' on port ${PUPPETSERVER_PORT} within ${TIMEOUT}s"
fi

# Asks the node, through NRPE from the Nagios container, exactly as Nagios
# does. This covers the agent run and the NRPE path in one go.
nrpe() {
    docker exec "$NAGIOS" /opt/nagios/libexec/check_nrpe \
        -H localhost -p "$NRPE_PORT" -t 30 ${1:+-c "$1"}
}

if wait_for nrpe; then
    pass "NRPE on $NODE answers on port ${NRPE_PORT} ($(nrpe))"
else
    fail "NRPE on $NODE did not answer within ${TIMEOUT}s (first Puppet run installs it; see: docker logs $NODE)"
fi

# The first run on a fresh node installs packages and takes a few minutes.
if wait_for nrpe check_puppet_run; then
    pass "$(nrpe check_puppet_run | cut -d'|' -f1)"
else
    fail "Puppet agent run: $(nrpe check_puppet_run 2>&1 | tail -n1 | cut -d'|' -f1)"
fi

# ---------------------------------------------------------------------------
section "Nagios"

if docker exec "$NAGIOS" /opt/nagios/bin/nagios -v /opt/nagios/etc/nagios.cfg >/dev/null 2>&1; then
    pass "configuration is valid"
else
    fail "configuration is invalid (docker exec $NAGIOS /opt/nagios/bin/nagios -v /opt/nagios/etc/nagios.cfg)"
fi

ui_code=$(curl -s -o /dev/null --max-time 5 -w '%{http_code}' \
    -u "${NAGIOSADMIN_USER}:${NAGIOSADMIN_PASS}" "http://localhost:${NAGIOS_HTTP_PORT}/nagios/")
if [ "$ui_code" = 200 ]; then
    pass "web UI answers at http://localhost:${NAGIOS_HTTP_PORT}/nagios/"
else
    fail "web UI at http://localhost:${NAGIOS_HTTP_PORT}/nagios/ answered HTTP ${ui_code}"
fi

# ---------------------------------------------------------------------------
section "Nagios checks (fresh results)"

# Prints one line per host and service: last_check|state|host|service|output
read_status() {
    docker exec "$NAGIOS" awk '
        /^(hoststatus|servicestatus) \{/ { inside = 1; host = svc = out = ""; state = last = 0; next }
        !inside { next }
        /^\thost_name=/           { host = substr($0, index($0, "=") + 1) }
        /^\tservice_description=/ { svc = substr($0, index($0, "=") + 1) }
        /^\tcurrent_state=/       { state = substr($0, index($0, "=") + 1) }
        /^\tlast_check=/          { last = substr($0, index($0, "=") + 1) }
        /^\tplugin_output=/       { out = substr($0, index($0, "=") + 1) }
        /^\t\}/                   { print last "|" state "|" host "|" svc "|" out; inside = 0 }
    ' /opt/nagios/var/status.dat
}

# Nagios only accepts whole-second timestamps; step back one so checks
# started in this second count as fresh.
started=$(( $(date +%s) - 1 ))
now=$(date +%s)
hosts=$(read_status | awk -F'|' '$4 == "" { print $3 }')
{
    for host in $hosts; do
        echo "[$now] SCHEDULE_FORCED_HOST_CHECK;$host;$now"
        echo "[$now] SCHEDULE_FORCED_HOST_SVC_CHECKS;$host;$now"
    done
} | docker exec -i "$NAGIOS" sh -c 'cat > /opt/nagios/var/rw/nagios.cmd'

all_fresh() {
    read_status | awk -F'|' -v t="$started" '$1 < t { stale = 1 } END { exit stale }'
}
if ! wait_for all_fresh; then
    echo "  ${YELLOW}Some checks did not rerun within ${TIMEOUT}s; showing their last result.${RESET}"
fi

labels=(OK WARNING CRITICAL UNKNOWN)
host_labels=(UP DOWN UNREACHABLE)
total=0
while IFS='|' read -r _ state host svc output; do
    total=$((total + 1))
    if [ -z "$svc" ]; then
        name="$host (host)"
        label=${host_labels[$state]:-UNKNOWN}
    else
        name="$host / $svc"
        label=${labels[$state]:-UNKNOWN}
    fi
    output=${output%%|*}
    if [ "$state" = 0 ]; then
        pass "$name: $output"
    else
        fail "$name is $label: $output"
    fi
done < <(read_status | sort -t'|' -k3,3 -k4,4)

# ---------------------------------------------------------------------------
echo
if [ "$failures" -eq 0 ]; then
    echo "${GREEN}${BOLD}All checks passed${RESET} (${total} Nagios hosts and services)."
    exit 0
fi
echo "${RED}${BOLD}${failures} check(s) failed.${RESET}"
echo "If only app checks failed, make sure the app is running (pnpm dev, the worker, and apps/backend/docker-compose.yml)."
exit 1
