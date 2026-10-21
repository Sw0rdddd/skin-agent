param([switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$projectRoot = Split-Path -Parent $PSScriptRoot
$distributionPath = Join-Path $projectRoot '.artifacts\skin'
$npmPrefix = (& npm prefix --global).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Cannot resolve npm global prefix.' }
$commands = @(Get-Command skin -All -ErrorAction SilentlyContinue)
foreach ($command in $commands) {
    $ownedShim = $command.Source -and (Split-Path -Parent $command.Source) -eq $npmPrefix
    if (-not $ownedShim -or -not (Test-Path -LiteralPath $command.Source) -or -not ((Get-Content -LiteralPath $command.Source -Raw -Encoding UTF8) -match '@skinalpha[\\/]skin')) {
        throw "The skin command is already provided by another installation: $($command.Source)"
    }
}
foreach ($shimName in @('skin', 'skin.cmd', 'skin.ps1')) {
    $shimPath = Join-Path $npmPrefix $shimName
    if ((Test-Path -LiteralPath $shimPath) -and -not ((Get-Content -LiteralPath $shimPath -Raw -Encoding UTF8) -match '@skinalpha[\\/]skin')) { throw "Refusing to overwrite command: $shimPath" }
}
Push-Location -LiteralPath $projectRoot
try {
    if (-not $SkipBuild) {
        & npm run build:offline
        if ($LASTEXITCODE -ne 0) { throw 'skin build failed.' }
    }
    & node scripts/package-skin.mjs
    if ($LASTEXITCODE -ne 0) { throw 'skin packaging failed.' }
    $packOutput = & npm pack $distributionPath --pack-destination (Join-Path $projectRoot '.artifacts') --ignore-scripts --json
    if ($LASTEXITCODE -ne 0) { throw 'skin npm packaging failed.' }
    $packageInfo = ($packOutput -join "`n") | ConvertFrom-Json
    $archivePath = Join-Path (Join-Path $projectRoot '.artifacts') $packageInfo[0].filename
    & npm install --global --ignore-scripts $archivePath
    if ($LASTEXITCODE -ne 0) { throw 'skin installation failed.' }
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $persistentEntries = @((($userPath + ';' + $machinePath) -split ';') | ForEach-Object { $_.TrimEnd('\') })
    if ($persistentEntries -notcontains $npmPrefix.TrimEnd('\')) {
        [Environment]::SetEnvironmentVariable('Path', (($userPath.TrimEnd(';') + ';' + $npmPrefix).TrimStart(';')), 'User')
    }
    if (($env:Path -split ';') -notcontains $npmPrefix) { $env:Path += ';' + $npmPrefix }
    & node scripts/migrate-skin-profile.mjs
    if ($LASTEXITCODE -ne 0) { throw 'skin profile migration failed; the original profile is preserved.' }
    & powershell -NoProfile -Command 'skin --version'
    if ($LASTEXITCODE -ne 0) { throw 'skin did not start in a new PowerShell process.' }
    $oldManifest = Join-Path $npmPrefix 'node_modules\@skinalpha\cs\package.json'
    if (Test-Path -LiteralPath $oldManifest) {
        $oldPackage = Get-Content -LiteralPath $oldManifest -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($oldPackage.name -eq '@skinalpha/cs') {
            & npm uninstall --global --ignore-scripts '@skinalpha/cs'
            if ($LASTEXITCODE -ne 0) { throw 'Cannot remove the previous cs command.' }
        }
    }
    Write-Output 'skin installed. Open a new PowerShell window and run skin.'
}
finally { Pop-Location }
