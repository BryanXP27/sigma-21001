# Despliegue de SIGMA 21001 en Google Cloud Run
#
# Uso (PowerShell, desde la raíz del repositorio):
#   ./deploy/cloud-run.ps1 -ProjectId "mi-proyecto" -Mode demo
#   ./deploy/cloud-run.ps1 -ProjectId "mi-proyecto" -Mode production
#
# Requisitos: Google Cloud CLI instalado y autenticado (gcloud auth login).
# Los secretos se guardan en Secret Manager; nunca se escriben en el repo.

[CmdletBinding()]
param(
  [string]$ProjectId = $env:GCP_PROJECT_ID,
  [string]$Region = "us-central1",
  [string]$Service = "sigma-21001",
  [ValidateSet("demo", "production")]
  [string]$Mode = "demo",
  [string]$RuntimeServiceAccount = "sigma-21001-runtime",
  [switch]$SetupDatabase,
  [switch]$SkipDeploy
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

function Assert-Command([string]$Name) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "No se encontró '$Name'. Instala Google Cloud CLI: https://cloud.google.com/sdk/docs/install"
  }
}

function Invoke-Gcloud {
  param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Arguments)
  & gcloud @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "gcloud falló: gcloud $($Arguments -join ' ')"
  }
}

function Test-Secret([string]$Name) {
  & gcloud secrets describe $Name --project $ProjectId *> $null
  return $LASTEXITCODE -eq 0
}

function New-RandomSecret {
  $bytes = New-Object byte[] 48
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  return [Convert]::ToBase64String($bytes)
}

function Read-PlainSecret([string]$Prompt) {
  $secure = Read-Host $Prompt -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try {
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}

function Set-SecretValue([string]$Name, [string]$Value) {
  $temp = [IO.Path]::GetTempFileName()
  try {
    [IO.File]::WriteAllText($temp, $Value, [Text.UTF8Encoding]::new($false))
    & gcloud secrets create $Name --replication-policy=automatic --data-file=$temp --project $ProjectId *> $null
    if ($LASTEXITCODE -ne 0) {
      & gcloud secrets versions add $Name --data-file=$temp --project $ProjectId *> $null
      if ($LASTEXITCODE -ne 0) { throw "No se pudo guardar el secreto $Name." }
    }
  } finally {
    Remove-Item -Force $temp -ErrorAction SilentlyContinue
  }
}

Assert-Command gcloud
Assert-Command node

if (-not $ProjectId) {
  $ProjectId = (& gcloud config get-value project 2>$null).Trim()
}
if (-not $ProjectId -or $ProjectId -eq "(unset)") {
  throw "Indica el proyecto con -ProjectId o ejecuta: gcloud config set project TU_PROYECTO"
}

Write-Host "Proyecto: $ProjectId | Región: $Region | Servicio: $Service | Modo: $Mode" -ForegroundColor Cyan

Invoke-Gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com --project $ProjectId

# Cuenta de servicio exclusiva para ejecutar Cloud Run.
& gcloud iam service-accounts describe "$RuntimeServiceAccount@$ProjectId.iam.gserviceaccount.com" --project $ProjectId *> $null
if ($LASTEXITCODE -ne 0) {
  Invoke-Gcloud iam service-accounts create $RuntimeServiceAccount --display-name="SIGMA 21001 runtime" --project $ProjectId
}
$serviceAccountEmail = "$RuntimeServiceAccount@$ProjectId.iam.gserviceaccount.com"

# --- Secretos base ---------------------------------------------------------
if (-not (Test-Secret "sigma-database-url")) {
  $databaseUrl = Read-PlainSecret "Pega la DATABASE_URL de PostgreSQL (incluye ?sslmode=require)"
  if (-not $databaseUrl.StartsWith("postgres")) {
    throw "La DATABASE_URL debe empezar con postgres:// o postgresql://"
  }
  Set-SecretValue "sigma-database-url" $databaseUrl
  Write-Host "Secreto sigma-database-url creado." -ForegroundColor Green
} else {
  Write-Host "Secreto sigma-database-url ya existe; se reutiliza." -ForegroundColor Yellow
}

if (-not (Test-Secret "sigma-jwt-secret")) {
  Set-SecretValue "sigma-jwt-secret" (New-RandomSecret)
  Write-Host "Secreto sigma-jwt-secret generado." -ForegroundColor Green
}

if (-not (Test-Secret "sigma-otp-secret")) {
  Set-SecretValue "sigma-otp-secret" (New-RandomSecret)
  Write-Host "Secreto sigma-otp-secret generado." -ForegroundColor Green
}

if ($Mode -eq "production") {
  if (-not (Test-Secret "sigma-twilio-account-sid")) {
    Set-SecretValue "sigma-twilio-account-sid" (Read-PlainSecret "TWILIO_ACCOUNT_SID")
  }
  if (-not (Test-Secret "sigma-twilio-auth-token")) {
    Set-SecretValue "sigma-twilio-auth-token" (Read-PlainSecret "TWILIO_AUTH_TOKEN")
  }
  if (-not (Test-Secret "sigma-twilio-from-number")) {
    Set-SecretValue "sigma-twilio-from-number" (Read-PlainSecret "TWILIO_FROM_NUMBER (formato +15005550006)")
  }
}

$secretNames = @("sigma-database-url", "sigma-jwt-secret", "sigma-otp-secret")
if ($Mode -eq "production") {
  $secretNames += @("sigma-twilio-account-sid", "sigma-twilio-auth-token", "sigma-twilio-from-number")
}

foreach ($name in $secretNames) {
  Invoke-Gcloud secrets add-iam-policy-binding $name `
    --member="serviceAccount:$serviceAccountEmail" `
    --role="roles/secretmanager.secretAccessor" `
    --project $ProjectId *> $null
}

if ($SetupDatabase) {
  Write-Host "Aplicando esquema y datos demo si la base está vacía..." -ForegroundColor Cyan
  $previousDatabaseUrl = $env:DATABASE_URL
  try {
    $env:DATABASE_URL = (& gcloud secrets versions access latest --secret=sigma-database-url --project $ProjectId).Trim()
    & node (Join-Path $root "backend/setup-neon.mjs")
    if ($LASTEXITCODE -ne 0) { throw "La preparación de la base de datos falló." }
  } finally {
    $env:DATABASE_URL = $previousDatabaseUrl
  }
}

if ($SkipDeploy) {
  Write-Host "Listo. Se omitió el despliegue por -SkipDeploy." -ForegroundColor Green
  return
}

$provider = if ($Mode -eq "production") { "twilio" } else { "sandbox" }
$demoMode = if ($Mode -eq "production") { "false" } else { "true" }

$envVars = @(
  "NODE_ENV=production",
  "PORT=8080",
  "SMS_PROVIDER=$provider",
  "DEMO_MODE=$demoMode",
  "PG_POOL_MAX=5"
) -join ","

$secretMappings = @(
  "DATABASE_URL=sigma-database-url:latest",
  "JWT_SECRET=sigma-jwt-secret:latest",
  "OTP_SECRET=sigma-otp-secret:latest"
)
if ($Mode -eq "production") {
  $secretMappings += @(
    "TWILIO_ACCOUNT_SID=sigma-twilio-account-sid:latest",
    "TWILIO_AUTH_TOKEN=sigma-twilio-auth-token:latest",
    "TWILIO_FROM_NUMBER=sigma-twilio-from-number:latest"
  )
}
$secretMappings = $secretMappings -join ","

Write-Host "Construyendo y desplegando en Cloud Run..." -ForegroundColor Cyan
Invoke-Gcloud run deploy $Service `
  --source $root `
  --region $Region `
  --platform managed `
  --allow-unauthenticated `
  --service-account $serviceAccountEmail `
  --port 8080 `
  --memory 512Mi `
  --cpu 1 `
  --min-instances 0 `
  --max-instances 4 `
  --concurrency 80 `
  --timeout 300 `
  --set-env-vars $envVars `
  --set-secrets $secretMappings `
  --project $ProjectId

$serviceUrl = (& gcloud run services describe $Service --region $Region --format="value(status.url)" --project $ProjectId).Trim()
if ($serviceUrl) {
  Invoke-Gcloud run services update $Service `
    --region $Region `
    --update-env-vars "WEB_ORIGIN=$serviceUrl" `
    --project $ProjectId
  Write-Host ""
  Write-Host "SIGMA 21001 desplegado en: $serviceUrl" -ForegroundColor Green
  Write-Host "Salud: $serviceUrl/api/health" -ForegroundColor Green
  Write-Host "Base de datos: $serviceUrl/api/health/db" -ForegroundColor Green
}
