param([string]$Digest)
$ErrorActionPreference = 'Stop'
$settings = New-Object System.Security.Cryptography.CspParameters(24)
$settings.KeyContainerName = 'Raylane.LocalRenderer.v1'
$settings.Flags = [System.Security.Cryptography.CspProviderFlags]::UseNonExportableKey
$rsa = New-Object System.Security.Cryptography.RSACryptoServiceProvider(2048, $settings)
try {
    if ($Digest) {
        $bytes = [Convert]::FromBase64String($Digest)
        [Convert]::ToBase64String($rsa.SignHash($bytes, 'SHA256'))
    } else {
        [Convert]::ToBase64String($rsa.ExportParameters($false).Modulus)
    }
} finally {
    $rsa.Dispose()
}
