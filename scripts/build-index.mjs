// Builds index.json (the catalog GuildOP reads) from every <module>/module.json, and the module table of README.md.
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

// Twins: one source file, two modules. The file reads its own module.json to know which one it is.
for (const [from, to] of [['fivem', 'redm'], ['twitch', 'kick']]) copyFileSync(`${root}/${from}/index.js`, `${root}/${to}/index.js`);

const items = readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(`${root}/${d.name}/module.json`))
  .map((d) => {
    const m = JSON.parse(readFileSync(`${root}/${d.name}/module.json`, 'utf8'));
    if (m.name !== d.name) throw new Error(`${d.name}/module.json says "${m.name}"`);
    return m;
  })
  .sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(`${root}/index.json`, JSON.stringify(items, null, 2) + '\n');

const readme = `${root}/README.md`;
const table = ['| Module | What it does |', '| --- | --- |', ...items.map((m) => `| \`${m.name}\` | ${m.description.en} |`)].join('\n');
writeFileSync(readme, readFileSync(readme, 'utf8').replace(/<!-- modules -->[\s\S]*<!-- \/modules -->/, () => `<!-- modules -->\n${table}\n<!-- /modules -->`));
console.log(`${items.length} modules`);
