# Start or stop an isolated PostgreSQL cluster using a local Windows installation.
param([ValidateSet('start','stop')][string]$Action = 'start')
$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $PSScriptRoot
$dataDir = Join-Path $projectDir '.local\pg-dev'
$logPath = Join-Path $projectDir '.local\postgres.log'
$pgControl = Get-Command pg_ctl.exe -ErrorAction SilentlyContinue
if ($pgControl) {
  $binDir = Split-Path -Parent $pgControl.Source
} else {
  $installed = Get-ChildItem "$env:ProgramFiles\PostgreSQL" -Directory |
    Where-Object { Test-Path (Join-Path $_.FullName 'bin\pg_ctl.exe') } |
    Sort-Object { [int]$_.Name } -Descending | Select-Object -First 1
  if (!$installed) { throw 'Install PostgreSQL or use the Docker Compose database.' }
  $binDir = Join-Path $installed.FullName 'bin'
}

if ($Action -eq 'stop') {
  & "$binDir\pg_ctl.exe" -D $dataDir stop -m fast -w
  exit $LASTEXITCODE
}
if (!(Test-Path (Join-Path $dataDir 'PG_VERSION'))) {
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dataDir) | Out-Null
  $pwFile = Join-Path (Split-Path -Parent $dataDir) ([guid]::NewGuid().ToString() + '.tmp')
  try {
    Set-Content -LiteralPath $pwFile -Value 'outbox_local_only' -Encoding ascii
    & "$binDir\initdb.exe" -D $dataDir -U outbox -A scram-sha-256 --encoding=UTF8 --locale=C "--pwfile=$pwFile"
    if ($LASTEXITCODE -ne 0) { throw 'Could not initialize the local development database.' }
  } finally {
    if (Test-Path -LiteralPath $pwFile) { Remove-Item -LiteralPath $pwFile }
  }
}
& "$binDir\pg_ctl.exe" -D $dataDir status *> $null
if ($LASTEXITCODE -ne 0) {
  & "$binDir\pg_ctl.exe" -D $dataDir -l $logPath -o '-h 127.0.0.1 -p 55432' -w start
  if ($LASTEXITCODE -ne 0) { throw "Could not start PostgreSQL. See $logPath." }
}
Write-Host 'Local PostgreSQL is ready on 127.0.0.1:55432 (database postgres, role outbox).'
