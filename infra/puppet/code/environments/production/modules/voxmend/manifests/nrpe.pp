# @summary NRPE agent so Nagios can run checks on this node.
#
# Containers have no init system, so NRPE is started directly (base
# provider) and restarted whenever its config or checks change.
class voxmend::nrpe {
  $plugin_dir = '/usr/local/lib/voxmend-nrpe'

  package { ['nagios-nrpe-server', 'monitoring-plugins-basic']:
    ensure  => installed,
    require => Exec['voxmend-apt-update'],
  }

  file { $plugin_dir:
    ensure => directory,
    owner  => 'root',
    group  => 'root',
    mode   => '0755',
  }

  ['check_puppet_run', 'check_media_tools', 'check_object_storage'].each |$plugin| {
    file { "${plugin_dir}/${plugin}":
      ensure => file,
      owner  => 'root',
      group  => 'root',
      mode   => '0755',
      source => "puppet:///modules/voxmend/${plugin}",
      notify => Service['nrpe'],
    }
  }

  file { '/run/nagios':
    ensure  => directory,
    owner   => 'nagios',
    group   => 'nagios',
    mode    => '0755',
    require => Package['nagios-nrpe-server'],
  }

  file { '/etc/nagios/nrpe.cfg':
    ensure  => file,
    owner   => 'root',
    group   => 'root',
    mode    => '0644',
    content => epp('voxmend/nrpe.cfg.epp', {
      'allowed_hosts' => $voxmend::nrpe_allowed_hosts,
      'plugin_dir'    => $plugin_dir,
      'data_dir'      => $voxmend::data_dir,
      'lastrunfile'   => $voxmend::puppet_lastrunfile,
      'bucket_url'    => "${voxmend::s3_endpoint}/${voxmend::s3_bucket}",
    }),
    require => Package['nagios-nrpe-server'],
    notify  => Service['nrpe'],
  }

  service { 'nrpe':
    ensure     => running,
    provider   => base,
    start      => '/usr/sbin/nrpe -c /etc/nagios/nrpe.cfg -d',
    stop       => 'pkill -x nrpe; sleep 1',
    status     => 'pgrep -x nrpe',
    hasrestart => false,
    require    => File['/run/nagios'],
  }
}
