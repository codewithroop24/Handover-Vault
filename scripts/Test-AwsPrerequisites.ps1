[CmdletBinding()]
param(
    [string]$Region = 'ap-south-1'
)

$ErrorActionPreference = 'Stop'

foreach ($tool in @('aws', 'sam', 'node', 'npm', 'py')) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
        throw "Required command '$tool' was not found. Install it and open a new PowerShell window."
    }
}

Write-Host "Checking AWS identity in $Region..." -ForegroundColor Cyan
$identityText = & aws sts get-caller-identity --region $Region --output json 2>&1
if ($LASTEXITCODE -ne 0) {
    throw "AWS CLI is installed but not authenticated. Run 'aws configure sso' (recommended when your account uses IAM Identity Center), sign in, then rerun this script. AWS CLI output: $identityText"
}
$identity = $identityText | ConvertFrom-Json
Write-Host "Authenticated account: $($identity.Account)" -ForegroundColor Green
Write-Host "Principal: $($identity.Arn)" -ForegroundColor Green
Write-Host "Node: $(& node --version) | npm: $(& npm --version) | Python: $(& py --version) | SAM: $(& sam --version)" -ForegroundColor Green
Write-Host 'Prerequisite check passed. No AWS resources have been created.' -ForegroundColor Green
