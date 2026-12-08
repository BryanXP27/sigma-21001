#!/usr/bin/env bash
# Despliegue de SIGMA 21001 en Google Cloud Run (Cloud Shell / Linux / macOS).
#
# Uso:
#   ./deploy/cloud-run.sh --project mi-proyecto --mode demo
#   ./deploy/cloud-run.sh --project mi-proyecto --mode production
#
# Requisitos: gcloud autenticado y con permisos de Owner/Editor en el proyecto.

set -euo pipefail

PROJECT_ID="${GCP_PROJECT_ID:-}"
REGION="us-central1"
SERVICE="sigma-21001"
MODE="demo"
RUNTIME_SA="sigma-21001-runtime"
SETUP_DATABASE="false"
SKIP_DEPLOY="false"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --project) PROJECT_ID="$2"; shift 2 ;;
    --region) REGION="$2"; shift 2 ;;
    --service) SERVICE="$2"; shift 2 ;;
    --mode) MODE="$2"; shift 2 ;;
    --setup-database) SETUP_DATABASE="true"; shift ;;
    --skip-deploy) SKIP_DEPLOY="true"; shift ;;
    -h|--help) sed -n '1,20p' "$0"; exit 0 ;;
    *) echo "Opción desconocida: $1"; exit 1 ;;
  esac
done

if [[ "$MODE" != "demo" && "$MODE" != "production" ]]; then
  echo "El modo debe ser 'demo' o 'production'."; exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

command -v gcloud >/dev/null || { echo "Falta gcloud. Instala Google Cloud CLI."; exit 1; }
command -v node >/dev/null || { echo "Falta Node.js 20+."; exit 1; }

if [[ -z "$PROJECT_ID" ]]; then
  PROJECT_ID="$(gcloud config get-value project 2>/dev/null || true)"
fi
if [[ -z "$PROJECT_ID" || "$PROJECT_ID" == "(unset)" ]]; then
  echo "Indica el proyecto con --project o ejecuta: gcloud config set project TU_PROYECTO"
  exit 1
fi

echo "Proyecto: $PROJECT_ID | Región: $REGION | Servicio: $SERVICE | Modo: $MODE"

gcloud services enable \
  run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  --project "$PROJECT_ID"

SA_EMAIL="$RUNTIME_SA@$PROJECT_ID.iam.gserviceaccount.com"
if ! gcloud iam service-accounts describe "$SA_EMAIL" --project "$PROJECT_ID" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$RUNTIME_SA" \
    --display-name "SIGMA 21001 runtime" --project "$PROJECT_ID"
fi

secret_exists() {
  gcloud secrets describe "$1" --project "$PROJECT_ID" >/dev/null 2>&1
}

create_secret() {
  local name="$1" value="$2"
  printf '%s' "$value" | gcloud secrets create "$name" \
    --replication-policy=automatic --data-file=- --project "$PROJECT_ID" >/dev/null
}

ensure_secret() {
  local name="$1" prompt="$2" value
  if secret_exists "$name"; then
    echo "Secreto $name ya existe; se reutiliza."
    return
  fi
  read -rsp "$prompt: " value
  echo
  create_secret "$name" "$value"
  echo "Secreto $name creado."
}

ensure_generated_secret() {
  local name="$1"
  if secret_exists "$name"; then return; fi
  create_secret "$name" "$(openssl rand -base64 48 | tr -d '\n')"
  echo "Secreto $name generado."
}

ensure_secret "sigma-database-url" "DATABASE_URL de PostgreSQL (incluye ?sslmode=require)"
ensure_generated_secret "sigma-jwt-secret"
ensure_generated_secret "sigma-otp-secret"

SECRET_NAMES=(sigma-database-url sigma-jwt-secret sigma-otp-secret)
if [[ "$MODE" == "production" ]]; then
  ensure_secret "sigma-twilio-account-sid" "TWILIO_ACCOUNT_SID"
  ensure_secret "sigma-twilio-auth-token" "TWILIO_AUTH_TOKEN"
  ensure_secret "sigma-twilio-from-number" "TWILIO_FROM_NUMBER (+15005550006)"
  SECRET_NAMES+=(sigma-twilio-account-sid sigma-twilio-auth-token sigma-twilio-from-number)
fi

for name in "${SECRET_NAMES[@]}"; do
  gcloud secrets add-iam-policy-binding "$name" \
    --member="serviceAccount:$SA_EMAIL" \
    --role="roles/secretmanager.secretAccessor" \
    --project "$PROJECT_ID" >/dev/null
done

if [[ "$SETUP_DATABASE" == "true" ]]; then
  echo "Aplicando esquema y datos demo si la base está vacía..."
  DATABASE_URL="$(gcloud secrets versions access latest --secret=sigma-database-url --project "$PROJECT_ID")" \
    node "$ROOT/backend/setup-neon.mjs"
fi

if [[ "$SKIP_DEPLOY" == "true" ]]; then
  echo "Listo. Se omitió el despliegue por --skip-deploy."
  exit 0
fi

if [[ "$MODE" == "production" ]]; then
  PROVIDER="twilio"; DEMO_MODE="false"
else
  PROVIDER="sandbox"; DEMO_MODE="true"
fi

ENV_VARS="NODE_ENV=production,PORT=8080,SMS_PROVIDER=$PROVIDER,DEMO_MODE=$DEMO_MODE,PG_POOL_MAX=5"
SECRET_MAPPINGS="DATABASE_URL=sigma-database-url:latest,JWT_SECRET=sigma-jwt-secret:latest,OTP_SECRET=sigma-otp-secret:latest"
if [[ "$MODE" == "production" ]]; then
  SECRET_MAPPINGS+=",TWILIO_ACCOUNT_SID=sigma-twilio-account-sid:latest,TWILIO_AUTH_TOKEN=sigma-twilio-auth-token:latest,TWILIO_FROM_NUMBER=sigma-twilio-from-number:latest"
fi

echo "Construyendo y desplegando en Cloud Run..."
gcloud run deploy "$SERVICE" \
  --source "$ROOT" \
  --region "$REGION" \
  --platform managed \
  --allow-unauthenticated \
  --service-account "$SA_EMAIL" \
  --port 8080 \
  --memory 512Mi \
  --cpu 1 \
  --min-instances 0 \
  --max-instances 4 \
  --concurrency 80 \
  --timeout 300 \
  --set-env-vars "$ENV_VARS" \
  --set-secrets "$SECRET_MAPPINGS" \
  --project "$PROJECT_ID"

SERVICE_URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --format='value(status.url)' --project "$PROJECT_ID")"
if [[ -n "$SERVICE_URL" ]]; then
  gcloud run services update "$SERVICE" \
    --region "$REGION" \
    --update-env-vars "WEB_ORIGIN=$SERVICE_URL" \
    --project "$PROJECT_ID"
  echo
  echo "SIGMA 21001 desplegado en: $SERVICE_URL"
  echo "Salud: $SERVICE_URL/api/health"
  echo "Base de datos: $SERVICE_URL/api/health/db"
fi
