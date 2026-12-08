import pg from "pg";
import { pool as rootPool, pingDatabase } from "../db.js";

export { rootPool as pool, pingDatabase };
export type { PoolClient } from "pg";
