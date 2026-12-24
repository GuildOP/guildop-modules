export default ({ z, db, tr, v2, http, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  // GitHub publishes a feed for the commits and the releases of every public repository: no key, no limit to manage.
  const text = (s) => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim();
  const tag = (xml, name) => text(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(xml)?.[1] ?? '');
  async function feed(url) {
    const res = await http.request(url, { headers: { accept: 'application/atom+xml' } });
    if (!res.ok) throw new Error(res.status === 404 ? T('Repository or branch not found (it must be public).', 'Dépôt ou branche introuvable (il doit être public).') : `GitHub: HTTP ${res.status}`);
    return [...res.text.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, x]) => ({ id: tag(x, 'id'), title: tag(x, 'title').split('\n')[0].slice(0, 200), url: /<link[^>]*href="(https:\/\/github\.com\/[^"]+)"/.exec(x)?.[1] ?? null, author: tag(x, 'name'), body: tag(x, 'content').replace(/<li>/g, '• ').replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').trim() })).slice(0, 20);
  }
  const urls = (r) => [...(r.commits ? [['commits', `https://github.com/${r.repo}/commits/${r.branch ? `${encodeURIComponent(r.branch).replaceAll('%2F', '/')}` : 'HEAD'}.atom`]] : []), ...(r.releases ? [['releases', `https://github.com/${r.repo}/releases.atom`]] : [])];
  const esc = (s) => s.replace(/([\\`*_~|<>[\]@])/g, '\\$1');

  function commits(r, list) {
    const lines = list.slice(0, 10).map((c) => `[\`${c.id.split('/').pop().slice(0, 7)}\`](${c.url}) ${esc(c.title)}${c.author ? ` · ${esc(c.author)}` : ''}`);
    return v2.msg(v2.card({ color: 0x23a559, parts: [v2.text(`### 📝 ${r.repo}${r.branch ? ` · ${r.branch}` : ''}\n${lines.join('\n')}${list.length > 10 ? `\n-# +${list.length - 10}` : ''}`)] }));
  }
  const release = (r, x) => v2.msg(v2.card({ color: 0xf97316, parts: [v2.text(`${r.pingRole ? `<@&${r.pingRole}>\n` : ''}## 🚀 ${r.repo} · ${esc(x.title)}\n${x.body.slice(0, 1800)}`), x.url ? v2.row(v2.button(x.url, T('Read more', 'Lire la suite'))) : null] }), { roles: r.pingRole ? [r.pingRole] : [] });

  return {
    schema: z.object({
      repos: z.array(z.object({ key: z.string().regex(/^[a-z0-9]{2,12}$/), repo: z.string().trim().transform((s) => s.replace(/^https:\/\/github\.com\//, '').replace(/(\.git)?\/*$/, '')).pipe(z.string().regex(/^[\w.-]{1,40}\/[\w.-]{1,100}$/, 'owner/name')), branch: z.string().trim().max(100).regex(/^[\w./-]*$/).default(''), channel: snowflake.nullable().default(null), commits: z.boolean().default(true), releases: z.boolean().default(true), pingRole: snowflake.nullable().default(null) })).max(15).default([]),
    }),
    fields: [{ key: 'repos', type: 'list', idKey: 'key', itemLabel: 'repo', max: 15, label: { en: 'Public repositories', fr: 'Dépôts publics' }, help: { en: 'For a private repository, use the signed webhook (Docs, GitHub in Discord).', fr: 'Pour un dépôt privé, utilise le webhook signé (Documentation, GitHub dans Discord).' }, addLabel: { en: 'Add a repository', fr: 'Ajouter un dépôt' },
      blank: { repo: '', branch: '', channel: null, commits: true, releases: true, pingRole: null },
      fields: [
        { key: 'repo', type: 'text', label: { en: 'Repository (owner/name or its address)', fr: 'Dépôt (propriétaire/nom ou son adresse)' } },
        { key: 'branch', type: 'text', label: { en: 'Branch (empty = the main one)', fr: 'Branche (vide = la principale)' } },
        { key: 'channel', type: 'channel', label: { en: 'Channel', fr: 'Salon' } },
        { key: 'commits', type: 'bool', label: { en: 'New commits', fr: 'Nouveaux commits' } },
        { key: 'releases', type: 'bool', label: { en: 'New releases', fr: 'Nouvelles versions' } },
        { key: 'pingRole', type: 'role', label: { en: 'Role to ping for a release', fr: 'Rôle à mentionner pour une version' } },
      ] }],
    actions: [{
      key: 'test', label: { en: 'Post the latest news of every repository', fr: 'Publier les dernières nouvelles de chaque dépôt' },
      async run({ cfg, guildId }) {
        for (const r of cfg.repos) for (const [kind, url] of urls(r)) {
          const list = await feed(url).catch((e) => { throw new Error(`${r.repo}: ${e.message}`); });
          if (list.length && !await send(guildId, r.channel, kind === 'commits' ? commits(r, list.slice(0, 3)) : release({ ...r, pingRole: null }, list[0]))) throw new Error(`${r.repo}: ${T('pick a channel the bot can write in.', 'choisis un salon où le bot peut écrire.')}`);
        }
      },
    }],
    tables: ['github_seen'],
    migrations: ['CREATE TABLE github_seen (guild_id TEXT NOT NULL, feed TEXT NOT NULL, last_id TEXT NOT NULL, PRIMARY KEY (guild_id, feed));'],
    jobs: [{
      every: 5 * 60_000,
      async run({ cfg, guildId }) {
        for (const r of cfg.repos.filter((x) => x.channel)) for (const [kind, url] of urls(r)) {
          const list = await feed(url).catch(() => null);
          if (!list?.length) continue;
          const seen = db.get('SELECT last_id FROM github_seen WHERE guild_id = ? AND feed = ?', guildId, url)?.last_id;
          if (seen === list[0].id) continue;
          const at = list.findIndex((x) => x.id === seen);
          // First look, or the last known entry is gone (force push): start from here without flooding the channel.
          const fresh = !seen ? [] : at === -1 ? list.slice(0, 1) : list.slice(0, at);
          if (fresh.length) {
            if (kind === 'commits') await send(guildId, r.channel, commits(r, fresh));
            else for (const x of fresh.slice(0, 3).reverse()) await send(guildId, r.channel, release(r, x));
          }
          db.run('INSERT INTO github_seen (guild_id, feed, last_id) VALUES (?, ?, ?) ON CONFLICT(guild_id, feed) DO UPDATE SET last_id = excluded.last_id', guildId, url, list[0].id);
        }
      },
    }],
  };
};
