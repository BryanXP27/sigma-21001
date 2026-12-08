import { Pool } from 'pg';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const reset = process.argv.includes('--reset');

// Lee DATABASE_URL desde backend/.env para no duplicar credenciales
const envPath = path.join(here, '.env');
if (!fs.existsSync(envPath)) {
  console.error('❌ No existe backend/.env');
  process.exit(1);
}

const env = fs.readFileSync(envPath, 'utf8');
const match = env.match(/^DATABASE_URL=(.+)$/m);
if (!match) {
  console.error('❌ Falta DATABASE_URL en backend/.env');
  process.exit(1);
}

const DATABASE_URL = match[1].trim();
const pool = new Pool({ connectionString: DATABASE_URL });

async function runSqlFile(filePath) {
  const resolved = path.join(here, filePath);
  const sql = fs.readFileSync(resolved, 'utf8');
  console.log(`\nEjecutando ${filePath}...`);
  await pool.query(sql);
  console.log(`✅ ${filePath} aplicado correctamente.`);
}

async function main() {
  try {
    const info = await pool.query(
      "SELECT current_user, current_database(), pg_get_userbyid(nspowner) AS schema_owner FROM pg_namespace WHERE nspname = 'public'"
    );
    console.log('✅ Conexión a Neon exitosa:', info.rows[0]);

    if (reset) {
      console.log('🧹 Reiniciando el esquema public y todos sus datos...');
      await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
      await pool.query('CREATE SCHEMA public');
      await pool.query('GRANT ALL ON SCHEMA public TO neondb_owner');
    }

    const existing = await pool.query("SELECT to_regclass('public.users') AS users_table");
    if (existing.rows[0].users_table) {
      console.log('ℹ️  La base de datos ya está inicializada. No se volvieron a aplicar el esquema ni los datos demo.');
      return;
    }

    await runSqlFile('./db/init/001_schema.sql');
    await runSqlFile('./db/init/002_seed.sql');

    const tables = await pool.query(
      "SELECT count(*)::int AS total FROM information_schema.tables WHERE table_schema = 'public'"
    );
    const users = await pool.query('SELECT count(*)::int AS total FROM users');
    const students = await pool.query('SELECT count(*)::int AS total FROM students');

    console.log(`\n📦 Tablas creadas: ${tables.rows[0].total}`);
    console.log(`👤 Usuarios demo: ${users.rows[0].total}`);
    console.log(`🎓 Estudiantes demo: ${students.rows[0].total}`);
    console.log('\n🎉 Base de datos sigma21001 configurada y lista.');
  } catch (err) {
    console.error('\n❌ Error:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
