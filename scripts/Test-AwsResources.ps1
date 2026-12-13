[CmdletBinding()]
param(
    [string]$StackName = 'handover-vault',
    [string]$Region = 'ap-south-1'
)

$ErrorActionPreference = 'Stop'
$raw = & aws cloudformation describe-stacks --stack-name $StackName --region $Region --query 'Stacks[0].Outputs' --output json 2>&1
if ($LASTEXITCODE -ne 0) { throw "Could not read CloudFormation stack outputs: $raw" }
$map = @{}
foreach ($item in ($raw | ConvertFrom-Json)) { $map[[string]$item.OutputKey] = [string]$item.OutputValue }
foreach ($key in @('ApiUrl','ApiId','UserPoolId','UserPoolClientId','TableName','DocumentsBucketName','DocumentsKmsKeyArn')) {
    if (-not $map.ContainsKey($key) -or [string]::IsNullOrWhiteSpace($map[$key])) { throw "Stack output '$key' is missing." }
}

Write-Host 'Checking DynamoDB table...' -ForegroundColor Cyan
$tableStatus = & aws dynamodb describe-table --table-name $map['TableName'] --region $Region --query 'Table.TableStatus' --output text
if ($LASTEXITCODE -ne 0 -or $tableStatus -ne 'ACTIVE') { throw "DynamoDB table is not ACTIVE (status: $tableStatus)." }
Write-Host "DynamoDB: $tableStatus" -ForegroundColor Green

Write-Host 'Checking S3 public-access block...' -ForegroundColor Cyan
& aws s3api get-public-access-block --bucket $map['DocumentsBucketName'] --region $Region --output json | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'S3 public-access-block check failed.' }
Write-Host 'S3: bucket public-access block is configured.' -ForegroundColor Green

Write-Host 'Checking Cognito User Pool...' -ForegroundColor Cyan
$poolName = & aws cognito-idp describe-user-pool --user-pool-id $map['UserPoolId'] --region $Region --query 'UserPool.Name' --output text
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($poolName)) { throw 'Cognito User Pool check failed.' }
Write-Host "Cognito: $poolName" -ForegroundColor Green

Write-Host 'Checking Bedrock inference profile...' -ForegroundColor Cyan
$profileStatus = & aws bedrock get-inference-profile --inference-profile-identifier 'global.amazon.nova-2-lite-v1:0' --region $Region --query 'status' --output text 2>$null
if ($LASTEXITCODE -eq 0) {
    Write-Host "Bedrock profile: $profileStatus" -ForegroundColor Green
}
else {
    Write-Warning 'Bedrock profile could not be queried with the current CLI identity. Check model/profile availability and permissions before testing the Assistant.'
}

Write-Host ''
Write-Host 'API URL:       ' $map['ApiUrl']
Write-Host 'User Pool ID:  ' $map['UserPoolId']
Write-Host 'App Client ID: ' $map['UserPoolClientId']
Write-Host 'All mandatory infrastructure checks passed.' -ForegroundColor Green
