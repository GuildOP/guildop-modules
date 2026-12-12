// Builds index.json (the catalog GuildOP reads) from every <module>/module.json.
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const items = readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(`${root}/${d.name}/module.json`))
  .map((d) => JSON.parse(readFileSync(`${root}/${d.name}/module.json`, 'utf8')))
  .sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(`${root}/index.json`, JSON.stringify(items, null, 2) + '\n');
console.log(`${items.length} modules`);
