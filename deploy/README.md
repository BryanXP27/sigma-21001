# Despliegue en Google Cloud Run

SIGMA 21001 se despliega como **un único servicio de Cloud Run** que expone la API y sirve el frontend compilado. Esto evita CORS, reduce costos y mantiene una sola URL para la aplicación, el service worker y `/api`.

```text
Internet
   │
   ▼
Cloud Run: sigma-21001 (Node 20)
   ├── /api/*        → API Express + migraciones en runtime
   └── /*            → frontend Vite compilado (dist)
   │
   ▼
PostgreSQL (Neon o Cloud SQL) con SSL
```

La imagen se construye desde el `Dockerfile` de la raíz: compila backend y frontend, y en runtime instala solo dependencias de producción.

## Requisitos

- Proyecto de Google Cloud con facturación habilitada.
- [Google Cloud CLI](https://cloud.google.com/sdk/docs/install) instalado y autenticado:

  ```powershell
  gcloud auth login
  gcloud config set project TU_PROYECTO
  ```

- Una base PostgreSQL accesible por internet con SSL. Para el primer despliegue se puede seguir usando la base Neon `sigma21001`; no es obligatorio crear Cloud SQL.
- La cadena `DATABASE_URL` debe incluir `?sslmode=require`.

## Opción rápida: script

Desde la raíz del repositorio:

```powershell
# Demostración: datos ficticios, SMS simulado, OTP visible.
./deploy/cloud-run.ps1 -ProjectId "TU_PROYECTO" -Mode demo

# Producción real: exige Twilio y desactiva el modo demo.
./deploy/cloud-run.ps1 -ProjectId "TU_PROYECTO" -Mode production
```

En Cloud Shell o Linux/macOS:

```bash
./deploy/cloud-run.sh --project TU_PROYECTO --mode demo
./deploy/cloud-run.sh --project TU_PROYECTO --mode production
```

El script:

1. Habilita Cloud Run, Cloud Build, Artifact Registry y Secret Manager.
2. Crea la cuenta de servicio `sigma-21001-runtime`.
3. Guarda en Secret Manager `DATABASE_URL`, `JWT_SECRET` y `OTP_SECRET` (los dos últimos se generan aleatoriamente).
4. En modo producción, solicita y guarda las credenciales de Twilio.
5. Despliega la imagen y configura `WEB_ORIGIN` con la URL final.
6. Si usas `-SetupDatabase` / `--setup-database`, aplica el esquema y el seed cuando la base esté vacía.

## Opción manual

### 1. Habilitar servicios

```powershell
gcloud services enable `
  run.googleapis.com cloudbuild.googleapis.com `
  artifactregistry.googleapis.com secretmanager.googleapis.com `
  --project TU_PROYECTO
```

### 2. Crear los secretos

```powershell
# Cadena de conexión (se pega una sola vez y no queda en el historial del repo)
gcloud secrets create sigma-database-url --replication-policy=automatic --project TU_PROYECTO
gcloud secrets versions add sigma-database-url --data-file=- --project TU_PROYECTO

# Secretos de firma (genera valores largos y aleatorios con criptografía segura)
$bytes = New-Object byte[] 48
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
[Convert]::ToBase64String($bytes) |
  gcloud secrets create sigma-jwt-secret --data-file=- --project TU_PROYECTO

$bytes = New-Object byte[] 48
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
[Convert]::ToBase64String($bytes) |
  gcloud secrets create sigma-otp-secret --data-file=- --project TU_PROYECTO
```

> También puedes usar `openssl rand -base64 48` en Cloud Shell. No uses valores débiles ni reutilices contraseñas.

### 3. Cuenta de servicio y permisos

```powershell
gcloud iam service-accounts create sigma-21001-runtime `
  --display-name "SIGMA 21001 runtime" --project TU_PROYECTO

$SA = "sigma-21001-runtime@TU_PROYECTO.iam.gserviceaccount.com"
foreach ($secret in "sigma-database-url","sigma-jwt-secret","sigma-otp-secret") {
  gcloud secrets add-iam-policy-binding $secret `
    --member="serviceAccount:$SA" `
    --role="roles/secretmanager.secretAccessor" `
    --project TU_PROYECTO
}
```

### 4. Desplegar

Modo demostración:

```powershell
gcloud run deploy sigma-21001 `
  --source . `
  --region us-central1 `
  --platform managed `
  --allow-unauthenticated `
  --service-account "sigma-21001-runtime@TU_PROYECTO.iam.gserviceaccount.com" `
  --port 8080 `
  --memory 512Mi --cpu 1 `
  --min-instances 0 --max-instances 4 `
  --timeout 300 `
  --set-env-vars "NODE_ENV=production,PORT=8080,SMS_PROVIDER=sandbox,DEMO_MODE=true,PG_POOL_MAX=5" `
  --set-secrets "DATABASE_URL=sigma-database-url:latest,JWT_SECRET=sigma-jwt-secret:latest,OTP_SECRET=sigma-otp-secret:latest" `
  --project TU_PROYECTO
```

Producción real:

```powershell
gcloud run deploy sigma-21001 `
  --source . `
  --region us-central1 `
  --platform managed `
  --allow-unauthenticated `
  --service-account "sigma-21001-runtime@TU_PROYECTO.iam.gserviceaccount.com" `
  --port 8080 `
  --memory 512Mi --cpu 1 `
  --min-instances 0 --max-instances 4 `
  --timeout 300 `
  --set-env-vars "NODE_ENV=production,PORT=8080,SMS_PROVIDER=twilio,DEMO_MODE=false,PG_POOL_MAX=5" `
  --set-secrets "DATABASE_URL=sigma-database-url:latest,JWT_SECRET=sigma-jwt-secret:latest,OTP_SECRET=sigma-otp-secret:latest,TWILIO_ACCOUNT_SID=sigma-twilio-account-sid:latest,TWILIO_AUTH_TOKEN=sigma-twilio-auth-token:latest,TWILIO_FROM_NUMBER=sigma-twilio-from-number:latest" `
  --project TU_PROYECTO
```

## Preparar la base de datos

Si la base ya tiene el esquema y el seed (por ejemplo, la Neon actual), no hagas nada: al arrancar, la API aplica solo las migraciones incrementales.

Para una base nueva:

```powershell
$env:DATABASE_URL = "postgresql://usuario:clave@host/base?sslmode=require"
npm run db:setup
Remove-Item Env:DATABASE_URL
```

`db:setup` es idempotente: si detecta las tablas, no vuelve a cargar el seed. `db:reset` borra todos los datos y recrea la demo; no lo uses contra una base real.

## Verificar el despliegue

```powershell
$url = gcloud run services describe sigma-21001 --region us-central1 --format="value(status.url)"
Invoke-RestMethod "$url/api/health"
Invoke-RestMethod "$url/api/health/db"
```

- `/api/health` responde 200 si el proceso está vivo.
- `/api/health/db` responde 200 si PostgreSQL responde y 503 si no.
- Los logs están en:

  ```powershell
  gcloud run services logs tail sigma-21001 --region us-central1
  ```

- Abre la URL en el navegador e inicia sesión. En modo demo funcionan los usuarios ficticios del seed con la contraseña `Sigma2026`.

## Actualizar o revertir

Cada `gcloud run deploy` crea una revisión nueva. Para revertir:

```powershell
gcloud run revisions list --service sigma-21001 --region us-central1
gcloud run services update-traffic sigma-21001 `
  --region us-central1 `
  --to-revisions NOMBRE_DE_LA_REVISION=100
```

## Modos de ejecución

| Variable | Demo | Producción real |
|----------|------|-----------------|
| `NODE_ENV` | `production` | `production` |
| `DEMO_MODE` | `true` | `false` |
| `SMS_PROVIDER` | `sandbox` | `twilio` |
| OTP visible en la API | Sí | No |
| Restaurar seed desde la UI | Sí | No |
| SMS real | No | Sí |

`DEMO_MODE=true` solo es seguro con datos ficticios. Muestra los códigos OTP en la respuesta y permite restaurar el seed. **Nunca lo actives con datos de estudiantes reales.**

> Las notificaciones de alertas desde la bandeja siguen en modo simulación y se deshabilitan fuera de sandbox. Los códigos OTP del portal familiar y la recuperación de contraseña sí se envían por Twilio cuando `SMS_PROVIDER=twilio`. Si necesitas alertas por SMS reales, hay que conectar la bandeja `notification_outbox` al proveedor en una siguiente iteración.

## Seguridad antes de un uso real

- Cambia las contraseñas de los usuarios demo (`Sigma2026`) o elimina esas cuentas.
- Rota la contraseña de Neon que se compartió durante el desarrollo y actualiza el secreto `sigma-database-url`.
- No guardes `.env` ni valores reales en Git. El repositorio solo contiene `backend/.env.example`.
- Mantén `JWT_SECRET` y `OTP_SECRET` únicamente en Secret Manager.
- Si el servicio debe ser privado, quita `--allow-unauthenticated` y usa IAP o un balanceador interno.
- Configura alertas de presupuesto en Google Cloud para evitar sorpresas con Cloud Run.

## Cloud SQL opcional

Para migrar de Neon a Cloud SQL PostgreSQL:

1. Crea la instancia, la base `sigma21001` y un usuario dedicado.
2. Habilita la IP pública con SSL o usa el conector de Cloud SQL.
3. Actualiza el secreto `sigma-database-url` con la nueva cadena y `?sslmode=require`.
4. Ejecuta `npm run db:setup` contra la nueva base.
5. Vuelve a desplegar o actualiza el secreto; Cloud Run tomará la nueva versión en la siguiente revisión.

Cloud SQL no tiene una capa gratuita equivalente a Neon. Para la primera puesta en marcha, mantener Neon es la opción más económica.
