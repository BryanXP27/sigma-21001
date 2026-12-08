# Estructura del proyecto SIGMA 21001

SIGMA 21001 es la aplicación de asistencia escolar de la I.E.P. Zoilo Candela Sánchez. El diseño visual se mantiene alineado con `SIGMA_21001_Prototipo.html`, que se conserva como referencia aprobada. La aplicación real está separada en `frontend/` (interfaz) y `backend/` (API y base de datos).

## Arquitectura en 3 capas

El backend se organiza en tres capas con una dirección de dependencia clara:

| Capa | Carpeta | Responsabilidad |
|------|---------|-----------------|
| 1. Presentación | `backend/src/api/` | Rutas Express, validación de entrada con Zod, permisos por rol y códigos HTTP. **No contiene SQL.** |
| 2. Negocio | `backend/src/modules/` | Casos de uso por dominio: reglas, transacciones, auditoría y acceso a datos encapsulado. |
| 3. Datos / infraestructura | `backend/src/core/` y `backend/db/init/` | Pool único de PostgreSQL, migraciones, esquema y datos semilla. |

Regla de dependencia: `api → modules → core`. Los controladores nunca consultan la base directamente; toda consulta vive en el módulo de su dominio.

## Árbol del proyecto

```text
sigma-21001/
├── backend/
│   ├── src/
│   │   ├── api/                     # Capa 1: presentación (sin SQL)
│   │   │   ├── index.ts             # Router principal y /health
│   │   │   ├── auth.ts              # Login, logout, /me, OTP familiar
│   │   │   ├── sections.ts
│   │   │   ├── students.ts
│   │   │   ├── attendance.ts
│   │   │   ├── personnel.ts
│   │   │   ├── guardians.ts
│   │   │   ├── alerts.ts
│   │   │   ├── futs.ts
│   │   │   ├── reports.ts
│   │   │   ├── calendar.ts
│   │   │   ├── credentials.ts
│   │   │   ├── users.ts
│   │   │   ├── audit.ts
│   │   │   ├── config.ts
│   │   │   └── family.ts
│   │   ├── modules/                 # Capa 2: negocio y acceso a datos por dominio
│   │   │   ├── alerts/
│   │   │   ├── audit/
│   │   │   ├── auth-challenges/     # OTP y recuperación de contraseña
│   │   │   ├── calendar/
│   │   │   ├── config/
│   │   │   ├── credentials/
│   │   │   ├── family/
│   │   │   ├── futs/
│   │   │   ├── guardians/
│   │   │   ├── personnel/
│   │   │   ├── reports/
│   │   │   ├── sections/
│   │   │   ├── student-attendance/
│   │   │   ├── students/
│   │   │   └── users/
│   │   ├── core/                    # Capa 3: infraestructura transversal
│   │   │   ├── db.ts                # Reexporta el pool único
│   │   │   ├── auth.ts              # JWT, bcrypt, permisos y auditoría
│   │   │   ├── errors.ts            # AppError y errores tipados
│   │   │   ├── middleware.ts        # Manejo de errores y 404
│   │   │   ├── migrations.ts        # Migraciones incrementales en runtime
│   │   │   └── time.ts              # Fechas y hora de Perú
│   │   ├── db.ts                    # Pool único de PostgreSQL
│   │   └── server.ts                # Punto de entrada Express
│   ├── db/init/
│   │   ├── 001_schema.sql           # Esquema completo
│   │   └── 002_seed.sql             # Datos ficticios de demostración
│   ├── setup-neon.mjs               # Aplica esquema/seed (idempotente y con --reset)
│   ├── smoke-test.mjs               # Lecturas principales por rol
│   ├── e2e-test.mjs                 # Flujos de escritura de los 15 módulos
│   ├── tsconfig.build.json          # Compilación de producción sin pruebas
│   ├── vitest.config.ts             # Pruebas unitarias (excluye dist)
│   ├── .env.example
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── features/                # Pantallas por dominio
│   │   │   ├── audit/
│   │   │   ├── calendar/
│   │   │   ├── credentials/
│   │   │   ├── family/
│   │   │   ├── follow-up/alerts/
│   │   │   ├── follow-up/futs/
│   │   │   ├── guardians/
│   │   │   ├── personnel/
│   │   │   ├── reports/
│   │   │   ├── settings/
│   │   │   ├── students/
│   │   │   └── users/
│   │   ├── shared/                  # UI, iconos, archivos, fechas e importación
│   │   ├── api.ts                   # Cliente HTTP con autenticación
│   │   ├── offlineDb.ts             # Cola local en IndexedDB
│   │   ├── types.ts                 # Tipos compartidos del frontend
│   │   ├── App.tsx                  # Shell, login, navegación y vistas
│   │   ├── main.tsx                 # Arranque de React
│   │   └── styles.css
│   ├── public/
│   │   ├── insignia.png
│   │   └── sw.js                    # Modo sin conexión en producción
│   ├── index.html
│   ├── vite.config.ts
│   └── package.json
├── docker-compose.yml               # PostgreSQL local alternativo (puerto 5433)
├── Dockerfile                       # Imagen de Cloud Run (API + frontend)
├── .dockerignore
├── .gcloudignore
├── deploy/
│   ├── README.md                    # Guía de Cloud Run, secretos y verificación
│   ├── cloud-run.ps1                # Despliegue en Windows PowerShell
│   └── cloud-run.sh                 # Despliegue en Cloud Shell / Linux / macOS
├── package.json                     # Workspaces y scripts raíz
├── README.md
├── ESTRUCTURA_PROYECTO.md
├── DIAGRAMA_BASE_DATOS_SIGMA.{mmd,png,svg}
└── SIGMA_21001_Prototipo.html       # Prototipo aprobado (referencia visual)
```

## Despliegue

En Google Cloud Run se usa un solo servicio: `backend/src/server.ts` expone `/api/*` y, cuando `NODE_ENV=production`, sirve `frontend/dist` con fallback de SPA. La imagen se construye desde el `Dockerfile` raíz. Los secretos se inyectan desde Secret Manager y el detalle operativo está en [`deploy/README.md`](deploy/README.md).

| Modo | `DEMO_MODE` | `SMS_PROVIDER` | Uso |
|------|-------------|----------------|-----|
| Demostración | `true` | `sandbox` | Datos ficticios, OTP visible, sin SMS real |
| Producción | `false` | `twilio` | Datos reales, OTP por SMS |

## Responsabilidades

- **Frontend:** presenta la interfaz y recopila acciones. `features/` agrupa cada pantalla; `shared/` concentra componentes y utilidades reutilizables. Incluye autenticación real, menú por rol y almacenamiento offline en IndexedDB. `jszip` y `qrcode` se cargan bajo demanda para no inflar el paquete inicial.
- **Backend:** valida datos, aplica permisos y expone la API. Las rutas de `api/` delegan en `modules/`; ningún controlador ejecuta SQL. En producción también sirve el frontend compilado y las cabeceras de seguridad.
- **Base de datos:** PostgreSQL dedicado (`sigma21001`). El esquema y el seed están en `backend/db/init/`; en Cloud Run se usa SSL y un pool acotado por instancia.
- **Autenticación:** JWT con bcrypt y verificación de `token_version`; roles `direccion`, `subdireccion`, `pip`, `oficina`, `docente`, `auxiliar` y `apoderado`. Los OTP se firman con `OTP_SECRET` y los SMS reales salen por Twilio.

## Flujo de una petición

```text
Usuario → Frontend → api/ (controlador)
                         ↓ valida entrada y permisos
                    modules/ (reglas + acceso a datos)
                         ↓
                    PostgreSQL
Usuario ← Frontend ← respuesta JSON
```

Los permisos se validan siempre en el backend; ocultar opciones en la interfaz no protege los datos.

## Reglas de negocio clave

- La asistencia evita duplicados por estudiante y fecha (`client_event_id` único y `UNIQUE(session_id, student_id)`).
- El cierre de jornada es transaccional: registra faltas automáticas y genera alertas.
- Las correcciones, cierres y aprobaciones conservan autor y fecha (`recorded_by`, `closed_by`, `corrected_by`, `audit_log`).
- El FUT respeta un plazo configurable en días lectivos y exige una falta injustificada previa.
- La restauración de datos demo y los SMS reales quedan deshabilitados en producción.

## Criterios de orden mantenidos

- Un único pool de PostgreSQL (`backend/src/db.ts`) reutilizado por toda la aplicación.
- Sin archivos duplicados ni rutas huérfanas: cada módulo de `api/` tiene su módulo de negocio en `modules/`.
- Sin SQL en los controladores.
- `npm run db:setup` es idempotente; `npm run db:reset` recrea la demo desde cero.
- `npm run test:smoke` y `npm run test:e2e` validan la API en ejecución.
