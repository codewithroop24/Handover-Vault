[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $ProjectRoot
try {
    & npm run build
    if ($LASTEXITCODE -ne 0) { throw 'Frontend production build failed.' }

    $zipPath = Join-Path $ProjectRoot 'handover-vault-site.zip'
    if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
    Compress-Archive -Path (Join-Path $ProjectRoot 'dist\*') -DestinationPath $zipPath -Force
    Write-Host "Amplify deployment bundle created: $zipPath" -ForegroundColor Green
}
finally {
    Pop-Location
}
