# @summary Makes sure the video bucket and its CORS rules exist.
#
# Talks to the S3 API with curl's built-in SigV4 signing, so it works the
# same against floci locally and AWS S3 in production. Idempotent: nothing
# is sent when the bucket and CORS rules are already there.
class voxmend::storage {
  $bucket_url = "${voxmend::s3_endpoint}/${voxmend::s3_bucket}"
  $cors_file  = "${voxmend::config_dir}/s3-cors.xml"

  # Credentials go through the environment, never the command line.
  $curl = "curl -sS --fail --max-time 20 --aws-sigv4 'aws:amz:${voxmend::s3_region}:s3' --user \"\${S3_ACCESS_KEY_ID}:\${S3_SECRET_ACCESS_KEY}\""

  Exec {
    path        => ['/usr/bin', '/bin'],
    provider    => shell,
    environment => [
      "S3_ACCESS_KEY_ID=${voxmend::s3_access_key_id}",
      "S3_SECRET_ACCESS_KEY=${voxmend::s3_secret.unwrap}",
    ],
    logoutput   => on_failure,
  }

  exec { 'voxmend-s3-bucket':
    command => "${curl} -X PUT -o /dev/null '${bucket_url}'",
    unless  => "${curl} -I -o /dev/null '${bucket_url}'",
  }

  file { $cors_file:
    ensure  => file,
    owner   => 'root',
    group   => 'voxmend',
    mode    => '0640',
    content => epp('voxmend/s3-cors.xml.epp', {
      'origins' => $voxmend::cors_allowed_origins,
    }),
  }

  $put_cors = "${curl} -X PUT -o /dev/null -H 'Content-Type: application/xml' --data-binary @${cors_file} '${bucket_url}?cors'"

  # Bucket without CORS rules (new bucket, or rules removed by hand).
  exec { 'voxmend-s3-cors':
    command => $put_cors,
    unless  => "${curl} -o /dev/null '${bucket_url}?cors'",
    require => [Exec['voxmend-s3-bucket'], File[$cors_file]],
  }

  # The rules in Hiera changed: push the new ones.
  exec { 'voxmend-s3-cors-update':
    command     => $put_cors,
    refreshonly => true,
    subscribe   => File[$cors_file],
    require     => Exec['voxmend-s3-bucket'],
  }
}
