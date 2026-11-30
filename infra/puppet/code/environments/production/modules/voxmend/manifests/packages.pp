# @summary OS packages for the video worker (ffmpeg, Python, curl).
class voxmend::packages {
  # Refresh package lists when they are missing or older than a day.
  exec { 'voxmend-apt-update':
    command => 'apt-get update',
    path    => ['/usr/bin', '/bin', '/usr/sbin', '/sbin'],
    unless  => 'find /var/lib/apt/lists -maxdepth 1 -name "*_Packages*" -mmin -1440 | grep -q .',
  }

  package { $voxmend::system_packages:
    ensure  => installed,
    require => Exec['voxmend-apt-update'],
  }
}
