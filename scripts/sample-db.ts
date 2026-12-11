// Run from the project folder. Builds a sample budget file from the brief's December example, for trying the MCP server and the Shortcut.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, rmSync } from 'node:fs';
import { sampleData } from '../src/core/sample';
import { TABLES, type TableName, upsertSql } from '../src/core/schema';

const [out = 'sample.db', day = '2026-12-11'] = process.argv.slice(2);
rmSync(out, { force: true });
const db = new DatabaseSync(out);
for (const f of ['001_init.sql', '002_month_closes.sql']) db.exec(readFileSync(`src-tauri/migrations/${f}`, 'utf8'));
const data = sampleData(day);
for (const n of Object.keys(TABLES) as TableName[]) {
  for (const rec of data[n] as object[]) {
    const { sql, vals } = upsertSql(TABLES[n], rec as Record<string, unknown>);
    db.prepare(sql.replace(/\$\d+/g, '?')).run(...(vals as (string | number | null)[]));
  }
}
db.prepare("INSERT INTO settings (key, value) VALUES ('settings', ?)").run(JSON.stringify(data.settings));
db.close();
console.log(`wrote ${out}`);
