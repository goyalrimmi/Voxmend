# @summary Configures a Voxmend video worker node.
#
# Installs the media toolchain the video processor needs, writes the app
# configuration, makes sure the S3 bucket and its CORS rules exist (floci
# locally) and sets up NRPE so Nagios can monitor the node.
#
# All parameters are looked up in Hiera (data/common.yaml).
#
# @param s3_endpoint          Object storage endpoint URL.
# @param s3_region            Region used to sign S3 requests.
# @param s3_bucket            Bucket for original and processed videos.
# @param s3_access_key_id     Access key for the bucket.
# @param s3_secret_access_key Secret key for the bucket.
# @param cors_allowed_origins Web app origins allowed to upload directly.
# @param redis_url            Redis used by the job queue.
# @param whisper_model        faster-whisper model size for transcription.
# @param remove_fillers       Whether filler words are cut by default.
# @param nrpe_allowed_hosts   Addresses allowed to query NRPE.
# @param puppet_lastrunfile   Path of the agent's last run summary.
# @param system_packages      OS packages the worker needs.
# @param install_dir          Where the application lives.
# @param data_dir             Parent of the workspace; its disk is monitored.
# @param workspace_dir        Scratch space for videos being processed.
# @param config_dir           Where configuration files are written.
class voxmend (
  Pattern[/^https?:\/\/[^\/]+$/] $s3_endpoint,
  String[1]        $s3_region,
  String[3]        $s3_bucket,
  String[1]        $s3_access_key_id,
  Variant[String[1], Sensitive[String[1]]] $s3_secret_access_key,
  Array[String[1]] $cors_allowed_origins,
  String[1]        $redis_url,
  String[1]        $whisper_model,
  Boolean          $remove_fillers,
  Array[String[1]] $nrpe_allowed_hosts,
  String[1]        $puppet_lastrunfile,
  Array[String[1]] $system_packages = ['ffmpeg', 'python3', 'python3-venv', 'curl', 'ca-certificates'],
  String[1]        $install_dir = '/opt/voxmend',
  String[1]        $data_dir = '/var/lib/voxmend',
  String[1]        $workspace_dir = "${data_dir}/workspace",
  String[1]        $config_dir = '/etc/voxmend',
) {
  # Always handle the secret as Sensitive so it never shows in logs/reports.
  $s3_secret = $s3_secret_access_key ? {
    Sensitive => $s3_secret_access_key,
    default   => Sensitive($s3_secret_access_key),
  }

  contain voxmend::packages
  contain voxmend::config
  contain voxmend::storage
  contain voxmend::nrpe

  Class['voxmend::packages']
  -> Class['voxmend::config']
  -> Class['voxmend::storage']
  -> Class['voxmend::nrpe']
}
