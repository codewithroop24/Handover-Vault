[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][ValidatePattern('^[^\s@]+@[^\s@]+\.[^\s@]+$')][string]$Email,
    [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$Name,
    [Parameter(Mandatory = $true)][ValidatePattern('^[a-zA-Z0-9-]{2,40}$')][string]$SocietyId,
    [string]$StackName = 'handover-vault',
    [string]$Region = 'ap-south-1'
)

$ErrorActionPreference = 'Stop'
$poolId = & aws cloudformation describe-stacks --stack-name $StackName --region $Region --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue | [0]" --output text
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($poolId) -or $poolId -eq 'None') {
    throw "Could not retrieve UserPoolId from stack '$StackName'. Deploy the backend first."
}

& aws cognito-idp admin-get-user --user-pool-id $poolId --username $Email --region $Region --output json *> $null
$exists = ($LASTEXITCODE -eq 0)
if (-not $exists) {
    $payload = @{
        UserPoolId = $poolId
        Username = $Email
        UserAttributes = @(
            @{ Name = 'email'; Value = $Email.ToLowerInvariant() }
            @{ Name = 'email_verified'; Value = 'true' }
            @{ Name = 'name'; Value = $Name }
            @{ Name = 'custom:societyId'; Value = $SocietyId }
        )
        DesiredDeliveryMediums = @('EMAIL')
    } | ConvertTo-Json -Depth 6
    $tempFile = Join-Path $env:TEMP ("hv-cognito-admin-" + [guid]::NewGuid().ToString('N') + '.json')
    try {
        [System.IO.File]::WriteAllText($tempFile, $payload, [System.Text.UTF8Encoding]::new($false))
        & aws cognito-idp admin-create-user --cli-input-json "file://$tempFile" --region $Region --output json | Out-Host
        if ($LASTEXITCODE -ne 0) { throw 'Cognito could not create the administrator. Check the email, user-pool schema, and IAM permissions.' }
    }
    finally {
        Remove-Item $tempFile -Force -ErrorAction SilentlyContinue
    }
}
else {
    Write-Host 'Cognito user already exists; updating the society assignment and Admin group.' -ForegroundColor Yellow
}

& aws cognito-idp admin-update-user-attributes --user-pool-id $poolId --username $Email --user-attributes "Name=custom:societyId,Value=$SocietyId" --region $Region
if ($LASTEXITCODE -ne 0) { throw 'Could not set custom:societyId on the Cognito user.' }

& aws cognito-idp admin-add-user-to-group --user-pool-id $poolId --username $Email --group-name Admin --region $Region
if ($LASTEXITCODE -ne 0) { throw 'Could not add the user to the Admin group.' }

Write-Host "Administrator ready: $Email ($SocietyId)." -ForegroundColor Green
Write-Host 'Cognito sends a temporary password by email for a newly created user. Complete the new-password prompt on first sign-in.' -ForegroundColor Green
