import "dotenv/config";
import cors from "cors";
import express from "express";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import apiRouter from "./api/index.js";
import { errorHandler, notFoundHandler } from "./core/middleware.js";
import { applyRuntimeMigrations } from "./core/migrations.js";
import { validateAuthConfiguration } from "./core/auth.js";
import { pool } from "./db.js";

const app = express();
const port = Number(process.env.PORT ?? 3002);
const isProduction = process.env.NODE_ENV === "production";

const allowedOrigins = (process.env.WEB_ORIGIN ?? "http://127.0.0.1:5173")
  .split(",")
  .map((origin) => origin.trim().replace(/\/$/, ""))
  .filter(Boolean);

app.set("trust proxy", 1);

// Si el frontend se sirve desde el mismo servicio (Cloud Run), las peticiones
// son del mismo origen y no necesitan CORS. La lista permite además un
// frontend separado (por ejemplo, Firebase Hosting) configurando WEB_ORIGIN.
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({ limit: "1mb" }));

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("Permissions-Policy", "camera=(self), geolocation=(), microphone=()");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; " +
      "script-src 'self'; connect-src 'self'; font-src 'self' data:; worker-src 'self'; " +
      "frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
  next();
});

app.use("/api", apiRouter);

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const frontendDist = process.env.FRONTEND_DIST
  ? path.resolve(process.env.FRONTEND_DIST)
  : path.resolve(currentDir, "../../frontend/dist");
const frontendIndex = path.join(frontendDist, "index.html");
const serveFrontend = isProduction || process.env.SERVE_FRONTEND === "true";

if (serveFrontend && existsSync(frontendIndex)) {
  // Los archivos con hash de Vite se pueden cachear para siempre; el HTML y el
  // service worker deben revalidarse para que un despliegue nuevo se propague.
  app.use(
    express.static(frontendDist, {
      index: false,
      setHeaders(res, filePath) {
        if (
          filePath.endsWith(`${path.sep}index.html`) ||
          filePath.endsWith(`${path.sep}sw.js`)
        ) {
          res.setHeader("Cache-Control", "no-cache");
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        } else {
          res.setHeader("Cache-Control", "public, max-age=3600");
        }
      },
    })
  );

  // Fallback de la SPA: cualquier ruta sin extensión devuelve index.html.
  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    if (req.path.startsWith("/api")) return next();
    if (path.extname(req.path)) return next();
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(frontendIndex);
  });
} else if (isProduction) {
  console.warn(
    `No se encontró el frontend compilado en ${frontendDist}; el servicio solo expondrá la API.`
  );
}

app.use(notFoundHandler);
app.use(errorHandler);

async function start(): Promise<void> {
  validateAuthConfiguration();

  // Cloud Run puede arrancar antes de que la base de datos esté disponible.
  // Reintentamos unas pocas veces antes de dejar que la plataforma reinicie.
  const maxAttempts = 5;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await applyRuntimeMigrations();
      break;
    } catch (error) {
      if (attempt >= maxAttempts) throw error;
      console.error(
        `No se pudieron aplicar las migraciones (intento ${attempt}/${maxAttempts}). Reintentando...`
      );
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
  }

  const server = app.listen(port, "0.0.0.0", () => {
    console.log(
      `SIGMA 21001 API disponible en http://0.0.0.0:${port} (${process.env.NODE_ENV ?? "development"})`
    );
  });

  const shutdown = (signal: string) => {
    console.log(`Señal ${signal} recibida; cerrando el servicio...`);
    const forceExit = setTimeout(() => {
      console.error("El cierre excedió 8 segundos; finalizando de forma forzada.");
      process.exit(1);
    }, 8000);
    forceExit.unref();

    server.close(() => {
      void pool
        .end()
        .catch((error) => console.error("Error al cerrar el pool de PostgreSQL:", error))
        .finally(() => process.exit(0));
    });
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

void start().catch((error: unknown) => {
  console.error("No se pudo iniciar SIGMA 21001:", error);
  process.exitCode = 1;
});
