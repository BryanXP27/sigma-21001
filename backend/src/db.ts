import pg from "pg";

const { Pool } = pg;

const isProduction = process.env.NODE_ENV === "production";

/**
 * Pool único de PostgreSQL para toda la aplicación.
 *
 * En Cloud Run conviene limitar el número de conexiones (`PG_POOL_MAX`) porque
 * cada instancia abre su propio pool contra Neon o Cloud SQL. El valor por
 * defecto es conservador para no agotar el límite del proveedor.
 */
export const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ??
    "postgres://sigma:sigma_dev_only@localhost:5433/sigma21001",
  max: Number(process.env.PG_POOL_MAX ?? (isProduction ? 5 : 10)),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  application_name: "sigma-21001",
});

pool.on("error", (error) => {
  console.error("Error inesperado en una conexión inactiva de PostgreSQL:", error);
});

/** Comprueba que la base de datos responde. Se usa en el diagnóstico de salud. */
export async function pingDatabase(): Promise<boolean> {
  try {
    await pool.query("SELECT 1");
    return true;
  } catch (error) {
    console.error("La comprobación de salud de PostgreSQL falló:", error);
    return false;
  }
}
