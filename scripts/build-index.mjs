// Builds everything that is made from the modules: index.json (the catalog GuildOP reads), the module table of
// README.md, and the languages. Run it after every change:
//
//   node scripts/build-index.mjs            writes the files, says how much of each language is translated
//   node scripts/build-index.mjs check      changes nothing, fails when a file is out of step
//
// Languages: English and French are written in the modules. Every other language is one file in locales/, with the
// English sentence on the left. This script keeps those files in step with the code and gives each module its own
// share (<module>/locales.json), because GuildOP installs one folder at a time.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const check = process.argv[2] === 'check';
const stale = [];
const read = (f) => readFileSync(root + f, 'utf8').replaceAll('\r\n', '\n');
const write = (f, content) => {
  if (existsSync(root + f) && read(f) === content) return;
  if (check) stale.push(f); else writeFileSync(root + f, content);
};
const json = (v) => `${JSON.stringify(v, null, 2)}\n`;

// Twins: one source file, two modules. The file reads its own module.json to know which one it is.
for (const [from, to] of [['fivem', 'redm'], ['twitch', 'kick']]) write(`${to}/index.js`, read(`${from}/index.js`));

const manifests = readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(`${root}${d.name}/module.json`))
  .map((d) => {
    const m = JSON.parse(read(`${d.name}/module.json`));
    if (m.name !== d.name) throw new Error(`${d.name}/module.json says "${m.name}"`);
    return m;
  })
  .sort((a, b) => a.name.localeCompare(b.name));

// ---- What a module says ------------------------------------------------------------
// T('…', '…'), { en: '…' }, setDescription('…') and the choices of commands. A sentence with a value in it is written
// fill(T('Hi {name}', '…'), { name }): a `${name}` could not be looked up.
const QUOTED = String.raw`('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")`;
const SAID = new RegExp(String.raw`\bT\(\s*${QUOTED}|\ben: ${QUOTED}|setDescription\(${QUOTED}|\{ name: ${QUOTED}, (?:value|name_localizations)`, 'g');
const ALONE = new RegExp(String.raw`\{ en: ${QUOTED} \}`, 'g'); // no French next to it: it is in locales/fr.json
const value = (quoted) => Function(`return ${quoted}`)();
const LETTERS = /\p{L}{2}/u;
function sentences(m) {
  const code = read(`${m.name}/index.js`);
  const built = code.match(/\bT\(\s*`[^`]*\$\{[^`]*`/);
  if (built) throw new Error(`${m.name}: write ${built[0]} with fill() and {names}`);
  const said = [...code.matchAll(SAID)].map((x) => value(x.slice(1).find(Boolean)));
  return {
    all: new Set([m.title.en, m.description.en, ...(m.setup?.en ?? []), ...said].filter((s) => LETTERS.test(s))),
    alone: new Set([...code.matchAll(ALONE)].map((x) => value(x[1]))),
  };
}
const said = new Map(manifests.map((m) => [m.name, sentences(m)]));
const everything = [...new Set([...said.values()].flatMap((s) => [...s.all]))];
const alone = new Set([...said.values()].flatMap((s) => [...s.alone]));

const codes = readdirSync(`${root}locales`).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
const locales = Object.fromEntries(codes.map((code) => {
  const own = JSON.parse(read(`locales/${code}.json`));
  const wanted = code === 'fr' ? everything.filter((s) => alone.has(s)) : everything;
  const next = Object.fromEntries(wanted.map((s) => [s, own[s] ?? '']));
  write(`locales/${code}.json`, json(next));
  const done = Object.values(next).filter(Boolean).length;
  if (!check) console.log(`${code.padEnd(6)} ${Math.floor((done / wanted.length) * 100)}%${done < wanted.length ? `  ${wanted.length - done} left` : ''}`);
  return [code, next];
}));

for (const m of manifests) {
  const share = Object.fromEntries(codes.map((code) => [code, Object.fromEntries([...said.get(m.name).all].filter((s) => locales[code][s]).map((s) => [s, locales[code][s]]))]));
  write(`${m.name}/locales.json`, json(share));
}

// ---- The catalog -------------------------------------------------------------------
// It is read before a module is installed, so it carries every language itself.
const inEvery = (text) => ({ ...Object.fromEntries(codes.filter((c) => locales[c][text.en]).map((c) => [c, locales[c][text.en]])), ...text });
const catalog = manifests.map((m) => ({
  ...m,
  title: inEvery(m.title),
  description: inEvery(m.description),
  ...(m.setup ? { setup: { ...Object.fromEntries(codes.filter((c) => m.setup.en.every((s) => locales[c][s])).map((c) => [c, m.setup.en.map((s) => locales[c][s])])), ...m.setup } } : {}),
}));
write('index.json', json(catalog));

const table = ['| Module | What it does |', '| --- | --- |', ...manifests.map((m) => `| \`${m.name}\` | ${m.description.en} |`)].join('\n');
write('README.md', read('README.md').replace(/<!-- modules -->[\s\S]*<!-- \/modules -->/, () => `<!-- modules -->\n${table}\n<!-- /modules -->`));

if (stale.length) { console.error(`Out of step: ${stale.join(', ')}. Run "node scripts/build-index.mjs".`); process.exitCode = 1; } else console.log(`${manifests.length} modules, ${everything.length} sentences`);
