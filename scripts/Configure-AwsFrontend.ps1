[CmdletBinding()]
param(
    [string]$StackName = 'handover-vault',
    [string]$Region = 'ap-south-1'
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$ConfigPath = Join-Path $ProjectRoot 'frontend\js\config.js'

$outputText = & aws cloudformation describe-stacks --stack-name $StackName --region $Region --query 'Stacks[0].Outputs' --output json 2>&1
if ($LASTEXITCODE -ne 0) { throw "Could not read stack outputs. Check that stack '$StackName' deployed in '$Region'. AWS output: $outputText" }
$outputs = $outputText | ConvertFrom-Json
$map = @{}
foreach ($entry in $outputs) { $map[[string]$entry.OutputKey] = [string]$entry.OutputValue }

foreach ($required in @('ApiUrl', 'UserPoolId', 'UserPoolClientId')) {
    if (-not $map.ContainsKey($required) -or [string]::IsNullOrWhiteSpace($map[$required])) {
        throw "Required CloudFormation output '$required' is missing from stack '$StackName'."
    }
}

$api = ConvertTo-Json -InputObject $map['ApiUrl'] -Compress
$pool = ConvertTo-Json -InputObject $map['UserPoolId'] -Compress
$client = ConvertTo-Json -InputObject $map['UserPoolClientId'] -Compress
$regionJson = ConvertTo-Json -InputObject $Region -Compress
$contents = @"
/** Generated from CloudFormation stack '$StackName' in '$Region'. Do not add AWS credentials here. */
export const CONFIG = Object.freeze({
  API_BASE_URL: $api,
  COGNITO_USER_POOL_ID: $pool,
  COGNITO_CLIENT_ID: $client,
  AWS_REGION: $regionJson,
});
"@

if (Test-Path $ConfigPath) {
    Copy-Item $ConfigPath "$ConfigPath.bak" -Force
}
[System.IO.File]::WriteAllText($ConfigPath, $contents, [System.Text.UTF8Encoding]::new($false))
Write-Host 'Frontend AWS configuration updated from CloudFormation outputs:' -ForegroundColor Green
Write-Host "  API: $($map['ApiUrl'])"
Write-Host "  Cognito User Pool: $($map['UserPoolId'])"
Write-Host "  Cognito App Client: $($map['UserPoolClientId'])"
Write-Host 'A backup was saved as frontend\js\config.js.bak.' -ForegroundColor DarkGray
