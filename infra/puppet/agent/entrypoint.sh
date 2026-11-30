#!/bin/sh
# Points the agent at the Puppet Server and keeps it applying the catalog.
set -eu

SERVER="${PUPPET_SERVER:-puppet}"
CERTNAME="${PUPPET_CERTNAME:-$(hostname)}"
INTERVAL="${PUPPET_RUN_INTERVAL:-300}"

puppet config set server "$SERVER" --section main
puppet config set certname "$CERTNAME" --section main
puppet config set runinterval "$INTERVAL" --section agent

echo "Waiting for Puppet Server at ${SERVER}:8140 ..."
until curl -sfk -o /dev/null "https://${SERVER}:8140/status/v1/simple"; do
    sleep 5
done

echo "Puppet Server is up. Applying the catalog as ${CERTNAME} now and every ${INTERVAL}s."
# Runs immediately, then every runinterval; output goes to the container log.
exec puppet agent --no-daemonize --verbose --waitforcert 15
