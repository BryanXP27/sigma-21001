# SIGMA 21001

Aplicación funcional de asistencia escolar. El diseño de la interfaz React está alineado con `SIGMA_21001_Prototipo.html` (diseño aprobado por la I.E.P. Zoilo Candela Sánchez): mismos tokens CSS, componentes, iconografía Lucide, logo institucional y estructura de vistas. El prototipo se conserva como referencia original; la aplicación real está separada en `frontend/` y `backend/`.

## Requisitos

- Node.js 20 o posterior
- npm
- PostgreSQL (Neon gestionado para desarrollo o Docker Desktop con el motor iniciado)

## Inicio local

1. Copia `backend/.env.example` como `backend/.env` y completa `DATABASE_URL` con la cadena de conexión de la base dedicada `sigma21001` (Neon). Mantén `SMS_PROVIDER=sandbox` para desarrollo.
2. Instala dependencias desde la raíz:

   ```powershell
   npm install
   ```

3. Crea el esquema y carga los datos ficticios (solo si la base está vacía):

   ```powershell
   npm run db:setup
   ```

   El script es seguro de repetir: si detecta las tablas, no vuelve a aplicar el esquema ni el seed. Para volver a un estado limpio en desarrollo puedes usar `npm run db:reset`, que **borra todos los datos** de la base configurada y vuelve a cargar el seed.

4. En una terminal, inicia la API:

   ```powershell
   npm run dev:api
   ```

5. En otra terminal, inicia la interfaz:

   ```powershell
   npm run dev:web
   ```

6. Abre <http://127.0.0.1:5173> e ingresa con cualquiera de los usuarios demo y la contraseña `Sigma2026`.

La API estará disponible en <http://127.0.0.1:3002/api/health>. El puerto `3002` evita el conflicto con Grafana en `3001`.

### Alternativa con PostgreSQL en Docker

Si prefieres una base local en lugar de Neon, `docker compose up -d db` publica PostgreSQL en el puerto `5433`. Ajusta entonces `DATABASE_URL` en `backend/.env` y ejecuta `npm run db:setup`.

## Alcance actual

- Autenticación real con JWT y contraseñas cifradas con bcrypt. Roles: `direccion`, `subdireccion`, `pip`, `oficina`, `docente`, `auxiliar` y `apoderado`.
- Usuarios de demostración: los siete roles anteriores; contraseña para todos: `Sigma2026`.
- Registro de asistencia por lista manual o código QR (`SIGMA:E:<id>:<qr>`); la cámara usa `BarcodeDetector` cuando el navegador lo admite y permite ingresar el código manualmente.
- Estado sugerido por hora (`present`, `late`, `absent`) según el turno y los cortes configurables.
- Cierre de jornada transaccional: los estudiantes sin marcación quedan como faltantes y se generan alertas. Solo `direccion`, `subdireccion` y `pip` pueden reabrir la jornada o corregir registros; cada corrección conserva autor y motivo.
- Cola local en IndexedDB y sincronización idempotente al recuperar la conexión. `recorded_by` y `closed_by` identifican al usuario autenticado.
- Nómina de estudiantes y personal con importación validada desde CSV/XLSX; marcaciones de entrada y salida del personal.
- Alertas, justificaciones FUT con plazo de días lectivos, reportes exportables a CSV/XLSX/DOCX/PDF, calendario escolar, carnés QR, usuarios, bitácora y parámetros institucionales.
- Portal familiar real para `apoderado`, con el historial de los estudiantes vinculados a su cuenta.

La nómina y las credenciales de conexión de Docker son ficticias y exclusivas para desarrollo. El modo sin conexión requiere haber abierto la aplicación en línea al menos una vez para guardar la nómina de una sección. La API debe consultarse en <http://127.0.0.1:3002> para evitar resoluciones IPv6 alternativas.

## Verificación

```powershell
cd backend
npx tsc --noEmit
npx vitest run

cd ..\frontend
npx tsc --noEmit
npm run build
```

Con la API iniciada también puedes ejecutar las pruebas de integración:

```powershell
npm run test:smoke
npm run test:e2e
```

`test:smoke` recorre las lecturas principales de los siete roles. `test:e2e` valida los flujos de escritura: asistencia manual y sincronización, cierre/reapertura de jornada, alertas, FUT, reportes y archivo, calendario, configuración, carnés, OTP familiar en sandbox, marcaciones de personal y CRUD de estudiantes, apoderados y usuarios.

El esquema actual de la base de datos y sus relaciones están documentados en `DIAGRAMA_BASE_DATOS_SIGMA.{mmd,svg,png}`. Las columnas de corrección (`corrected_by`, `corrected_at`) y el resto de ajustes incrementales se aplican desde `backend/src/core/migrations.ts` al iniciar la API.

## Despliegue en Google Cloud

La aplicación está preparada para ejecutarse como **un único servicio de Cloud Run**: el mismo proceso sirve la API en `/api/*` y el frontend compilado en el resto de rutas. La guía completa, los secretos y los comandos están en [`deploy/README.md`](deploy/README.md).

```powershell
# Desde la raíz, con gcloud autenticado:
./deploy/cloud-run.ps1 -ProjectId "TU_PROYECTO" -Mode demo
```

En modo `demo` se usan datos ficticios, SMS simulado y OTP visible; es el modo recomendado para la primera validación. Para producción real usa `-Mode production`, que exige Twilio y desactiva el modo demo. Los secretos (`DATABASE_URL`, `JWT_SECRET`, `OTP_SECRET` y credenciales de Twilio) viven en Secret Manager y nunca se escriben en el repositorio.

La imagen se construye con el `Dockerfile` de la raíz (backend TypeScript + frontend Vite) y no incluye `.env`, diagramas ni el prototipo HTML.

## Arquitectura

El backend sigue una estructura en 3 capas: `api/` (presentación, sin SQL), `modules/` (reglas de negocio y acceso a datos por dominio) y `core/` + `db/init/` (infraestructura y esquema). El detalle del árbol y las responsabilidades está en [`ESTRUCTURA_PROYECTO.md`](ESTRUCTURA_PROYECTO.md).
