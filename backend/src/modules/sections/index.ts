import type { PoolClient } from "pg";
import { logAudit } from "../../core/auth.js";
import { NotFoundError } from "../../core/errors.js";

export interface SectionRow {
  id: string;
  level: string;
  grade: number;
  label: string;
  shift: "Mañana" | "Tarde";
  tutor: string | null;
  displayName: string;
}

export interface SectionUpdate {
  id: string;
  shift: "Mañana" | "Tarde";
  tutor: string | null;
}

const SECTION_COLUMNS = `s.id, s.level, s.grade, s.label, s.shift, s.tutor,
            concat(s.grade, '° ', s.label) AS "displayName"`;

/** Secciones del año lectivo vigente, opcionalmente acotadas a una sección. */
export async function listSections(
  client: PoolClient,
  sectionId?: string
): Promise<SectionRow[]> {
  const params: string[] = [];
  let sql = `SELECT ${SECTION_COLUMNS}
       FROM sections s
       JOIN academic_years ay ON ay.id = s.academic_year_id
      WHERE current_date BETWEEN ay.starts_on AND ay.ends_on`;
  if (sectionId) {
    params.push(sectionId);
    sql += ` AND s.id = $${params.length}`;
  }
  sql += ` ORDER BY s.level, s.grade, s.label`;
  const result = await client.query(sql, params);
  return result.rows;
}

export async function getSection(
  client: PoolClient,
  sectionId: string
): Promise<SectionRow | null> {
  const result = await client.query(
    `SELECT ${SECTION_COLUMNS}
       FROM sections s
      WHERE s.id = $1`,
    [sectionId]
  );
  if ((result.rowCount ?? 0) === 0) return null;
  return result.rows[0];
}

export async function sectionExists(
  client: PoolClient,
  sectionId: string
): Promise<boolean> {
  const result = await client.query(`SELECT 1 FROM sections WHERE id = $1`, [
    sectionId,
  ]);
  return (result.rowCount ?? 0) > 0;
}

export async function updateSections(
  client: PoolClient,
  sections: SectionUpdate[],
  byUser: string
): Promise<void> {
  for (const section of sections) {
    const updated = await client.query(
      `UPDATE sections
          SET shift = $2, tutor = $3
        WHERE id = $1
        RETURNING id`,
      [section.id, section.shift, section.tutor || null]
    );
    if ((updated.rowCount ?? 0) === 0) {
      throw new NotFoundError(`No se encontró la sección ${section.id}.`);
    }
    await logAudit(
      client,
      byUser,
      `Se actualizó la sección ${section.id} (turno: ${section.shift}; tutor: ${section.tutor || "sin asignar"})`
    );
  }
}
