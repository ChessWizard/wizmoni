<#
.SYNOPSIS
  Installs or upgrades wizmoni on Windows with Docker Desktop.

.DESCRIPTION
  Takes compose.yaml and its companions from the image itself, writes .env, starts the
  console and waits until it answers. Run it again to upgrade or change a setting: .env,
  compose.override.yaml and the data volume are kept. Needs Docker Desktop running Linux
  containers (the WSL 2 backend). Works in Windows PowerShell 5.1 and PowerShell 7.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1 -OwnerEmail you@example.com

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1 -Version 0.2.0
#>
[CmdletBinding()]
param(
  [string]$Dir = '',
  [string]$Image = '',
  [string]$Version = '',
  [int]$Port = 0,
  [string]$Url = '',
  [string]$BasePath = '',
  [string]$Bind = '',
  [string]$Domain = '',
  [string]$Database = '',
  [string]$DatabaseUrl = '',
  [string]$Conversations = '',
  [string]$OwnerEmail = '',
  [string]$OwnerName = '',
  [switch]$DockerSocket,
  [switch]$NoStart,
  [switch]$Yes
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { Write-Verbose "the console keeps its encoding" }

$DefaultImage = 'chesswizard07/wizmoni'
$PasswordMin = 10
$Utf8 = New-Object System.Text.UTF8Encoding($false)

function Say([string]$Text) { Write-Host "wizmoni: $Text" }
function Fail([string]$Text) { throw "wizmoni: $Text" }

if ($Database -and @('embedded', 'postgres', 'timescaledb', 'external') -notcontains $Database) {
  Fail '-Database is embedded, postgres, timescaledb or external'
}
if ($Database -eq 'external' -and -not $DatabaseUrl) { Fail '-Database external needs -DatabaseUrl' }
if ($DatabaseUrl -and $Database -ne 'external') { Fail '-DatabaseUrl goes with -Database external' }
if ($Conversations -and @('wizmoni', 'clickhouse') -notcontains $Conversations) { Fail '-Conversations is wizmoni or clickhouse' }
if ($Url -match '^https?://https?://') { Fail "-Url names the scheme twice ($Url): write it once, e.g. https://example.com/wizmoni" }
if ($Url -and $Url -notmatch '^https?://.') { Fail '-Url must start with http:// or https://, e.g. https://example.com/wizmoni' }
if ($Domain -match '://|/') { Fail '-Domain takes a host name only, e.g. status.example.com' }
if ($Port -lt 0 -or $Port -gt 65535) { Fail '-Port must be between 1 and 65535' }
$basePathGiven = $PSBoundParameters.ContainsKey('BasePath')
if ($basePathGiven) {
  $BasePath = $BasePath.Trim('/')
  if ($BasePath -notmatch '^[A-Za-z0-9._~/-]*$' -or $BasePath -match '//') {
    Fail '-BasePath may hold only letters, digits and . _ ~ - between slashes, e.g. /wizmoni'
  }
  if ($BasePath) { $BasePath = "/$BasePath" }
}

# Native programs report through exit codes; their stderr must not become PowerShell errors.
function Invoke-Docker([string[]]$Arguments) {
  $saved = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & docker @Arguments | Out-Host
    return $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $saved
  }
}

function Get-DockerOutput([string[]]$Arguments) {
  $saved = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $lines = & docker @Arguments 2>$null
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $saved
  }
  if ($null -eq $lines) { $lines = @() }
  return [pscustomobject]@{ Code = $code; Lines = @($lines) }
}

function Test-Docker([string[]]$Arguments) {
  return (Get-DockerOutput $Arguments).Code -eq 0
}

function Get-RandomHex {
  $buffer = New-Object byte[] 24
  $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $generator.GetBytes($buffer) } finally { $generator.Dispose() }
  return -join ($buffer | ForEach-Object { $_.ToString('x2') })
}

function Read-Secret([string]$Prompt) {
  $secure = Read-Host -Prompt $Prompt -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

function Confirm-Step([string]$Question) {
  if ($Yes) { return }
  $answer = Read-Host "wizmoni: $Question Continue? [y/N]"
  if (@('y', 'yes') -notcontains $answer.Trim().ToLowerInvariant()) { Fail 'stopped' }
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Fail 'Docker is not installed. Install Docker Desktop (winget install -e --id Docker.DockerDesktop, or https://docs.docker.com/desktop/setup/install/windows-install/), start it, then run this again.'
}

if (-not (Test-Docker @('info'))) {
  $desktop = $null
  if ($env:ProgramFiles) { $desktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe' }
  if ($desktop -and (Test-Path $desktop)) {
    Say 'starting Docker Desktop'
    Start-Process -FilePath $desktop
    $deadline = (Get-Date).AddMinutes(3)
    while (-not (Test-Docker @('info'))) {
      if ((Get-Date) -gt $deadline) { Fail 'Docker Desktop did not start within 3 minutes; start it by hand and run this again' }
      Start-Sleep -Seconds 3
    }
  } else {
    Fail 'Docker does not answer: start Docker Desktop and run this again'
  }
}

$osType = (Get-DockerOutput @('info', '--format', '{{.OSType}}')).Lines -join ''
if ($osType -ne 'linux') {
  Fail 'Docker Desktop runs Windows containers: right-click its icon in the taskbar, choose "Switch to Linux containers", then run this again'
}
if (-not (Test-Docker @('compose', 'version'))) { Fail 'Docker Compose v2 is missing: update Docker Desktop' }

if (-not $Dir) { $Dir = Join-Path $HOME 'wizmoni' }
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$Dir = (Resolve-Path $Dir).Path
Set-Location $Dir
$EnvFile = Join-Path $Dir '.env'

function Read-TextLine([string]$Path) {
  if (-not (Test-Path $Path)) { return @() }
  return @([System.IO.File]::ReadAllText($Path, $Utf8) -split "`r?`n")
}

function Write-TextLine([string]$Path, [string[]]$Lines) {
  $text = ($Lines -join "`n").TrimEnd("`n") + "`n"
  [System.IO.File]::WriteAllText($Path, $text, $Utf8)
}

function Get-EnvValue([string]$Key) {
  $found = ''
  foreach ($line in (Read-TextLine $EnvFile)) {
    if ($line.StartsWith("$Key=")) {
      $value = $line.Substring($Key.Length + 1)
      if ($value.Length -ge 2 -and ($value[0] -eq "'" -or $value[0] -eq '"') -and $value[$value.Length - 1] -eq $value[0]) {
        $value = $value.Substring(1, $value.Length - 2)
      }
      $found = $value
    }
  }
  return $found
}

function Write-EnvValue([string]$Key, [string]$Value) {
  if ($Value -match '^[A-Za-z0-9_./:@,+=-]*$') { $line = "$Key=$Value" } else { $line = "$Key='" + $Value.Replace("'", "\'") + "'" }
  $lines = New-Object System.Collections.Generic.List[string]
  $done = $false
  foreach ($existing in (Read-TextLine $EnvFile)) {
    if ($existing.StartsWith("$Key=")) {
      if (-not $done) { $lines.Add($line) }
      $done = $true
    } else {
      $lines.Add($existing)
    }
  }
  if (-not $done) { $lines.Add($line) }
  Write-TextLine $EnvFile $lines.ToArray()
}

function Get-ProfilesWith([string]$Profiles, [string]$Name) {
  $list = @($Profiles -split ',' | Where-Object { $_ })
  if ($list -notcontains $Name) { $list += $Name }
  return ($list -join ',')
}

function Get-ProfilesWithout([string]$Profiles, [string]$Name) {
  return (@($Profiles -split ',' | Where-Object { $_ -and $_ -ne $Name }) -join ',')
}

$firstInstall = -not (Test-Path $EnvFile)

if (-not $Image) { $Image = Get-EnvValue 'WIZMONI_IMAGE' }
if (-not $Image) { $Image = $DefaultImage }
if (-not $Version) { $Version = Get-EnvValue 'WIZMONI_VERSION' }
if (-not $Version) { $Version = 'latest' }
$ref = "${Image}:${Version}"

Say "pulling $ref"
if ((Invoke-Docker @('pull', $ref)) -ne 0) { Fail "cannot pull ${ref}: check the name and version, and run docker login first if the repository is private" }

foreach ($file in @('compose.yaml', 'Caddyfile', 'clickhouse.xml', '.env.example', 'install.ps1')) {
  $result = Get-DockerOutput @('run', '--rm', '--entrypoint', 'cat', $ref, "/opt/wizmoni/deploy/$file")
  if ($result.Code -ne 0) { Fail "cannot read $file from $ref" }
  Write-TextLine (Join-Path $Dir $file) $result.Lines
}
if ($firstInstall) { Copy-Item (Join-Path $Dir '.env.example') $EnvFile }

$profilesBefore = Get-EnvValue 'COMPOSE_PROFILES'
$profiles = $profilesBefore

Write-EnvValue 'WIZMONI_IMAGE' $Image
Write-EnvValue 'WIZMONI_VERSION' $Version
if ($Port -gt 0) { Write-EnvValue 'WIZMONI_PORT' ([string]$Port) }
$portValue = Get-EnvValue 'WIZMONI_PORT'
if ($Bind) { Write-EnvValue 'WIZMONI_BIND' $Bind }
if ($basePathGiven) { Write-EnvValue 'WIZMONI_BASE_PATH' $BasePath }
$base = Get-EnvValue 'WIZMONI_BASE_PATH'
if (-not $portValue) { $portValue = '3200' }

if ($Domain) {
  Write-EnvValue 'WIZMONI_DOMAIN' $Domain
  Write-EnvValue 'WIZMONI_BIND' '127.0.0.1'
  Write-EnvValue 'WIZMONI_SECURE_COOKIES' 'true'
  if (-not $Url) { $Url = "https://$Domain$base" }
  $profiles = Get-ProfilesWith $profiles 'https'
}
if (-not $Url -and $firstInstall) { $Url = "http://localhost:$portValue$base" }
if ($Url) { Write-EnvValue 'WIZMONI_URL' $Url }
if ($Url -like 'https://*') { Write-EnvValue 'WIZMONI_SECURE_COOKIES' 'true' }

if ($Database) {
  $previous = 'embedded'
  if (",$profilesBefore," -like '*,postgres,*') { $previous = 'postgres' } elseif (Get-EnvValue 'DATABASE_URL') { $previous = 'external' }
  $chosen = $Database
  if ($chosen -eq 'timescaledb') { $chosen = 'postgres' }
  if (-not $firstInstall -and $chosen -ne $previous) {
    Confirm-Step "The database changes from $previous to $Database; the new one starts empty and the old data stays where it is."
  }
  switch ($Database) {
    'embedded' {
      Write-EnvValue 'DATABASE_URL' ''
      $profiles = Get-ProfilesWithout $profiles 'postgres'
    }
    'external' {
      Write-EnvValue 'DATABASE_URL' $DatabaseUrl
      $profiles = Get-ProfilesWithout $profiles 'postgres'
    }
    default {
      $password = Get-EnvValue 'POSTGRES_PASSWORD'
      if (-not $password) { $password = Get-RandomHex }
      Write-EnvValue 'POSTGRES_PASSWORD' $password
      Write-EnvValue 'DATABASE_URL' "postgresql://wizmoni:$password@postgres:5432/wizmoni?schema=public"
      if ($Database -eq 'timescaledb') { Write-EnvValue 'POSTGRES_IMAGE' 'timescale/timescaledb:latest-pg17' } else { Write-EnvValue 'POSTGRES_IMAGE' 'postgres:17-alpine' }
      $profiles = Get-ProfilesWith $profiles 'postgres'
    }
  }
}
if ($Conversations -eq 'clickhouse') {
  $password = Get-EnvValue 'CLICKHOUSE_PASSWORD'
  if (-not $password) { $password = Get-RandomHex }
  Write-EnvValue 'CLICKHOUSE_PASSWORD' $password
  Write-EnvValue 'WIZMONI_CONVERSATIONS_URL' "http://wizmoni:$password@clickhouse:8123/wizmoni"
  $profiles = Get-ProfilesWith $profiles 'clickhouse'
} elseif ($Conversations -eq 'wizmoni') {
  if (",$profiles," -like '*,clickhouse,*') {
    Confirm-Step 'ClickHouse stops. Messages that moved there cannot be opened until it runs again: choose another place for every bot under Storage first, and wait until they are back.'
  }
  Write-EnvValue 'WIZMONI_CONVERSATIONS_URL' ''
  $profiles = Get-ProfilesWithout $profiles 'clickhouse'
}
Write-EnvValue 'COMPOSE_PROFILES' $profiles

if ($DockerSocket) {
  $override = Join-Path $Dir 'compose.override.yaml'
  if (-not (Test-Path $override)) {
    Write-TextLine $override @(
      '# Changes of your own to compose.yaml; upgrades never replace this file.',
      'services:',
      '  wizmoni:',
      '    volumes:',
      '      # Lets wizmoni read and scale Docker containers on this machine.',
      '      - /var/run/docker.sock:/var/run/docker.sock'
    )
  } elseif (-not ((Read-TextLine $override) -join "`n").Contains('docker.sock')) {
    Say "add - /var/run/docker.sock:/var/run/docker.sock under services.wizmoni.volumes in $override"
  }
}

$ownerPassword = ''
if ($OwnerEmail) {
  $ownerPassword = [string]$env:WIZMONI_OWNER_PASSWORD
  if (-not $ownerPassword) {
    $ownerPassword = Read-Secret "Password for $OwnerEmail (at least $PasswordMin characters)"
    if ($ownerPassword -cne (Read-Secret 'Once more')) { Fail 'the passwords differ' }
  }
  if ($ownerPassword.Length -lt $PasswordMin) { Fail "the password needs at least $PasswordMin characters" }
}

if ($NoStart) {
  Say "files written to $Dir; start with: cd `"$Dir`"; docker compose up -d"
  return
}

foreach ($name in @($profilesBefore -split ',' | Where-Object { $_ })) {
  if (@($profiles -split ',') -notcontains $name) {
    if ($name -eq 'https') { [void](Get-DockerOutput @('compose', '--profile', 'https', 'rm', '-sf', 'caddy')) }
    if ($name -eq 'postgres') { [void](Get-DockerOutput @('compose', '--profile', 'postgres', 'rm', '-sf', 'postgres')) }
    if ($name -eq 'clickhouse') { [void](Get-DockerOutput @('compose', '--profile', 'clickhouse', 'rm', '-sf', 'clickhouse')) }
  }
}

function Wait-Healthy {
  $container = (Get-DockerOutput @('compose', 'ps', '-q', 'wizmoni')).Lines -join ''
  if (-not $container) { Fail "the wizmoni container did not start; see: cd `"$Dir`"; docker compose logs wizmoni" }
  Write-Host -NoNewline 'wizmoni: waiting for the console to answer'
  for ($attempt = 0; $attempt -lt 120; $attempt++) {
    $state = ((Get-DockerOutput @('inspect', '-f', '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}} {{.RestartCount}}', $container)).Lines -join '').Trim()
    if (-not $state) { $state = 'missing 0' }
    $parts = $state.Split(' ')
    if ($parts[0] -eq 'healthy') { Write-Host ''; return }
    if (@('unhealthy', 'exited', 'dead', 'missing') -contains $parts[0]) { Write-Host ''; Fail "the console is $($parts[0]); see: cd `"$Dir`"; docker compose logs wizmoni" }
    if ($parts.Length -gt 1 -and [int]$parts[1] -ge 3) { Write-Host ''; Fail "the console keeps restarting; see: cd `"$Dir`"; docker compose logs wizmoni" }
    Write-Host -NoNewline '.'
    Start-Sleep -Seconds 5
  }
  Write-Host ''
  Fail "no answer after 10 minutes; see: cd `"$Dir`"; docker compose logs wizmoni"
}

Say 'starting'
if ($OwnerEmail) {
  $env:OWNER_EMAIL = $OwnerEmail
  $env:OWNER_NAME = $OwnerName
  $env:OWNER_PASSWORD = $ownerPassword
  try {
    if ((Invoke-Docker @('compose', 'up', '-d')) -ne 0) { Fail 'docker compose up failed' }
  } finally {
    Remove-Item Env:OWNER_EMAIL, Env:OWNER_NAME, Env:OWNER_PASSWORD -ErrorAction SilentlyContinue
  }
  Wait-Healthy
  # The owner is created when the sign-in page is first rendered; the container is then
  # recreated without the password, so it stays in no file and no container.
  if (Test-Docker @('compose', 'exec', '-T', 'wizmoni', 'sh', '-c', 'wget -q -O /dev/null http://127.0.0.1:3200$(cat /app/.next/.wizmoni-base-path 2>/dev/null)/login')) {
    Say "first owner: $OwnerEmail (unless an account already existed)"
  } else {
    Say 'could not open the sign-in page to create the owner; create it in the browser'
  }
}
if ((Invoke-Docker @('compose', 'up', '-d')) -ne 0) { Fail 'docker compose up failed' }
Wait-Healthy

$project = [string]$env:COMPOSE_PROJECT_NAME
if (-not $project) { $project = Get-EnvValue 'COMPOSE_PROJECT_NAME' }
if (-not $project) { $project = 'wizmoni' }
$finalUrl = Get-EnvValue 'WIZMONI_URL'
Say "running: $finalUrl"
Say "setup: $Dir (compose.yaml, .env); data: Docker volume ${project}_data"
Say "logs: cd `"$Dir`"; docker compose logs -f wizmoni"
Say "upgrade: powershell -ExecutionPolicy Bypass -File `"$(Join-Path $Dir 'install.ps1')`" -Version <new version>"
if (-not $OwnerEmail -and $firstInstall) {
  Say "open $finalUrl now and create the owner account: until one exists, anyone who reaches this address can"
}
