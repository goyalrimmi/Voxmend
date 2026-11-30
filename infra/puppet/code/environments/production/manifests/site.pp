# Node classification. Every Voxmend worker node gets the full profile;
# its settings come from Hiera (data/common.yaml, data/nodes/<certname>.yaml).

node /^voxmend-node/ {
  include voxmend
}

node default {
  notify { "No Voxmend role for ${trusted['certname']}; nothing to configure.": }
}
