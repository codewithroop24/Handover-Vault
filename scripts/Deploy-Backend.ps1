[CmdletBinding()]
param(
    [string]$Region = 'ap-south-1'
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$BackendPath = Join-Path $ProjectRoot 'backend'

if (-not (Get-Command aws -ErrorAction SilentlyContinue)) { throw 'AWS CLI is not installed.' }
if (-not (Get-Command sam -ErrorAction SilentlyContinue)) { throw 'AWS SAM CLI is not installed. Install it from https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html' }

& aws sts get-caller-identity --region $Region | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'AWS CLI credentials are not configured or the current session has expired. No deployment was started.' }

Push-Location $BackendPath
try {
    Write-Host 'Validating the SAM template...' -ForegroundColor Cyan
    & sam validate --template-file template.yaml --region $Region
    if ($LASTEXITCODE -ne 0) { throw 'SAM validation failed. Fix the reported template issue before deploying.' }

    Write-Host 'Building Lambda artifacts...' -ForegroundColor Cyan
    & sam build --template-file template.yaml
    if ($LASTEXITCODE -ne 0) { throw 'SAM build failed. No deployment was started.' }

    Write-Host 'Starting the guided deployment. Review every change-set item before approving it.' -ForegroundColor Yellow
    $samConfig = Join-Path $BackendPath 'samconfig.toml'
    if (Test-Path $samConfig) {
        & sam deploy --region $Region
    }
    else {
        & sam deploy --guided --region $Region
    }
    if ($LASTEXITCODE -ne 0) { throw 'SAM deployment did not complete successfully.' }
}
finally {
    Pop-Location
}
