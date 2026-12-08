import { Router } from "express";
import { z } from "zod";
import { pool } from "../db.js";
import { authMiddleware, resolveSectionForRole } from "../core/auth.js";
import { AppError } from "../core/errors.js";
import { getSection, listSections, updateSections } from "../modules/sections/index.js";

const router = Router();

const sectionIdSchema = z.string().min(1).max(12);

router.get("/", authMiddleware(), async (req: any, res) => {
  const scoped = resolveSectionForRole(req.user?.role, undefined);
  const client = await pool.connect();
  try {
    res.json(await listSections(client, scoped));
  } finally {
    client.release();
  }
});

router.get("/:id", authMiddleware(), async (req: any, res) => {
  const parsed = sectionIdSchema.safeParse(req.params.id);
  if (!parsed.success) {
    res.status(400).json({ error: "ID de sección inválido." });
    return;
  }
  const allowedSection = resolveSectionForRole(req.user?.role, parsed.data);
  if (allowedSection !== parsed.data) {
    res.status(403).json({ error: "No tienes permiso para consultar esta sección." });
    return;
  }
  const client = await pool.connect();
  try {
    const section = await getSection(client, parsed.data);
    if (!section) {
      res.status(404).json({ error: "Sección no encontrada." });
      return;
    }
    res.json(section);
  } finally {
    client.release();
  }
});

router.put(
  "/",
  authMiddleware(["direccion", "subdireccion"]),
  async (req: any, res) => {
    const schema = z.object({
      sections: z.array(
        z.object({
          id: sectionIdSchema,
          shift: z.enum(["Mañana", "Tarde"]),
          tutor: z.string().trim().max(120).nullable(),
        })
      ).min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Los datos de secciones no son válidos." });
      return;
    }

    const ids = parsed.data.sections.map((section) => section.id);
    if (new Set(ids).size !== ids.length) {
      res.status(400).json({ error: "No repitas secciones en una misma actualización." });
      return;
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await updateSections(client, parsed.data.sections, req.user.username);
      await client.query("COMMIT");
      res.json({ message: "Secciones y tutores guardados." });
    } catch (error) {
      await client.query("ROLLBACK");
      if (error instanceof AppError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      throw error;
    } finally {
      client.release();
    }
  }
);

export default router;
