# @summary Service account, directories and the app environment file.
class voxmend::config {
  group { 'voxmend':
    ensure => present,
    system => true,
  }

  user { 'voxmend':
    ensure     => present,
    system     => true,
    gid        => 'voxmend',
    home       => $voxmend::install_dir,
    shell      => '/usr/sbin/nologin',
    managehome => false,
    require    => Group['voxmend'],
  }

  file { [$voxmend::install_dir, $voxmend::config_dir]:
    ensure => directory,
    owner  => 'root',
    group  => 'voxmend',
    mode   => '0750',
  }

  # Readable so monitoring (NRPE runs as "nagios") can check its disk;
  # the workspace inside stays private.
  file { $voxmend::data_dir:
    ensure => directory,
    owner  => 'root',
    group  => 'voxmend',
    mode   => '0755',
  }

  file { $voxmend::workspace_dir:
    ensure => directory,
    owner  => 'voxmend',
    group  => 'voxmend',
    mode   => '0750',
  }

  # Read by the worker (systemd EnvironmentFile or `set -a; . file`).
  file { "${voxmend::config_dir}/voxmend.env":
    ensure    => file,
    owner     => 'root',
    group     => 'voxmend',
    mode      => '0640',
    show_diff => false,
    content   => Sensitive(epp('voxmend/voxmend.env.epp', {
      's3_endpoint'      => $voxmend::s3_endpoint,
      's3_region'        => $voxmend::s3_region,
      's3_bucket'        => $voxmend::s3_bucket,
      's3_access_key_id' => $voxmend::s3_access_key_id,
      's3_secret'        => $voxmend::s3_secret.unwrap,
      'redis_url'        => $voxmend::redis_url,
      'whisper_model'    => $voxmend::whisper_model,
      'remove_fillers'   => $voxmend::remove_fillers,
      'workspace_dir'    => $voxmend::workspace_dir,
    })),
  }
}
