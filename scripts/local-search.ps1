# Run the local Elasticsearch distribution in this terminal.
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$launcher = Join-Path $projectRoot '.local/elasticsearch-8.17.0/bin/elasticsearch.bat'
if (!(Test-Path -LiteralPath $launcher)) {
  throw 'Extract Elasticsearch 8.17.0 for Windows under .local or use the Compose elasticsearch service.'
}
$env:ES_JAVA_OPTS = '-Xms512m -Xmx512m'
& $launcher '-Ediscovery.type=single-node' '-Expack.security.enabled=false' '-Expack.security.autoconfiguration.enabled=false' '-Enetwork.host=127.0.0.1' '-Ehttp.port=9200' '-Expack.ml.enabled=false' '-Eingest.geoip.downloader.enabled=false'
exit $LASTEXITCODE
