# A Voxmend worker node. The image only contains the Puppet agent; Puppet
# itself installs and configures everything else (see puppet/code).
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        puppet-agent ca-certificates curl procps \
    && rm -rf /var/lib/apt/lists/*

COPY puppet.conf /etc/puppet/puppet.conf
COPY entrypoint.sh /usr/local/bin/voxmend-node-entrypoint
RUN chmod 0755 /usr/local/bin/voxmend-node-entrypoint

ENTRYPOINT ["/usr/local/bin/voxmend-node-entrypoint"]
