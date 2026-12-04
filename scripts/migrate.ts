import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("缺少环境变量 DATABASE_URL");
  }

  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const migrationsDir = path.resolve(process.cwd(), "db", "migrations");
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort((a, b) => a.localeCompare(b));

    const appliedRes = await client.query<{ filename: string }>(
      "SELECT filename FROM schema_migrations"
    );
    const appliedSet = new Set(appliedRes.rows.map((r) => r.filename));

    for (const filename of files) {
      if (appliedSet.has(filename)) {
        console.log(`[skip] ${filename} 已执行`);
        continue;
      }
      const sql = fs.readFileSync(path.join(migrationsDir, filename), "utf8");
      console.log(`[apply] ${filename} ...`);
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          "INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING",
          [filename]
        );
        await client.query("COMMIT");
        console.log(`[done] ${filename}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }

    const tableCountRes = await client.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
    );
    console.log(`迁移完成，当前 public 表数量：${tableCountRes.rows[0]?.cnt}`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("迁移执行失败:", err);
  process.exit(1);
});
