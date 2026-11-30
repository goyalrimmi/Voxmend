#!/bin/sh
# Prepares the stock manios/nagios image for Voxmend on every start, then
# hands over to the image's own start script. Safe to run repeatedly.
set -eu

NAGIOS_CFG=/opt/nagios/etc/nagios.cfg
RESOURCE_CFG=/opt/nagios/etc/voxmend-resource.cfg

# 1. Load the Voxmend object definitions (mounted read-only).
grep -qx 'cfg_dir=/opt/nagios/etc/voxmend' "$NAGIOS_CFG" ||
    echo 'cfg_dir=/opt/nagios/etc/voxmend' >> "$NAGIOS_CFG"

# 2. Drop the sample "localhost" host. With host networking it would check
#    the container's own filesystem and users, which is misleading.
sed -i 's|^cfg_file=/opt/nagios/etc/objects/localhost.cfg|#&|' "$NAGIOS_CFG"

# 3. Targets and credentials as $USERn$ macros, so object files stay free of
#    environment-specific values and secrets.
cat > "$RESOURCE_CFG" <<MACROS
\$USER20\$=/opt/Custom-Nagios-Plugins
\$USER21\$=${VOXMEND_API_HOST}
\$USER22\$=${VOXMEND_API_PORT}
\$USER23\$=${VOXMEND_WEB_HOST}
\$USER24\$=${VOXMEND_WEB_PORT}
\$USER25\$=${POSTGRES_HOST}
\$USER26\$=${POSTGRES_PORT}
\$USER27\$=${POSTGRES_DB}
\$USER28\$=${POSTGRES_USER}
\$USER29\$=${POSTGRES_PASSWORD}
\$USER30\$=${REDIS_HOST}
\$USER31\$=${REDIS_PORT}
\$USER32\$=${FLOCI_HOST}
\$USER33\$=${FLOCI_PORT}
\$USER34\$=${S3_BUCKET_NAME}
\$USER35\$=${PUPPETSERVER_HOST}
\$USER36\$=${PUPPETSERVER_PORT}
\$USER37\$=${NRPE_HOST}
\$USER38\$=${NRPE_PORT}
MACROS
chown root:nagios "$RESOURCE_CFG"
chmod 0640 "$RESOURCE_CFG"

grep -qx "resource_file=$RESOURCE_CFG" "$NAGIOS_CFG" ||
    echo "resource_file=$RESOURCE_CFG" >> "$NAGIOS_CFG"

# 4. Serve the web UI on the configured port (host networking: no remap).
sed -i "s/^Listen .*/Listen ${NAGIOS_HTTP_PORT}/" /etc/apache2/httpd.conf

# 5. Refuse to start with a broken configuration, and say why.
if ! /opt/nagios/bin/nagios -v "$NAGIOS_CFG" > /tmp/nagios-verify.log 2>&1; then
    cat /tmp/nagios-verify.log
    echo "Nagios configuration is invalid, see above." >&2
    exit 1
fi

echo "Voxmend Nagios config OK. Web UI on port ${NAGIOS_HTTP_PORT}."
exec /usr/local/bin/start_nagios
