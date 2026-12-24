export default ({ z, db, tr, v2, http, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const PATCH = /patch|update|hotfix|changelog|change log|release notes|\bv?\d+\.\d+(\.\d+)?\b|build \d+/i;
  const IMAGES = 'https://clan.akamai.steamstatic.com/images/';

  async function news(appId) {
    const d = await http.json(`https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?${new URLSearchParams({ appid: appId, count: '10', maxlength: '0', feeds: 'steam_community_announcements' })}`, { timeout: 15_000 });
    return (d.appnews?.newsitems ?? []).map((n) => ({ gid: String(n.gid), title: String(n.title).slice(0, 200), body: n.contents ?? '', at: n.date, patch: !!n.tags?.includes('patchnotes') || PATCH.test(n.title), url: `https://store.steampowered.com/news/app/${appId}/view/${n.gid}` }));
  }
  const image = (bb) => { const m = /\[img\]([^[]+)\[\/img\]/i.exec(bb)?.[1].trim().replace(/\{STEAM_CLAN(_LOC)?_IMAGE\}\//, IMAGES); return /^https:\/\/\S+$/.test(m ?? '') ? m : null; };
  // Steam writes in BBCode: headings, bold, lists and links become Discord markdown, the rest is dropped.
  function markdown(bb, max = 1800) {
    const s = String(bb).replace(/\r/g, '').replace(/\\\[/g, '\u0001').replace(/\\\]/g, '\u0002').replace(/\[img\][^[]*\[\/img\]|\[previewyoutube[^\]]*\]\[\/previewyoutube\]/gi, '')
      .replace(/\[h[1-4]\]/gi, '\n**').replace(/\[\/h[1-4]\]/gi, '**\n').replace(/\[\/?(?:b|strong)\]/gi, '**').replace(/\[\/?i\]/gi, '*').replace(/\[\/?u\]/gi, '__').replace(/\[\/?strike\]/gi, '~~')
      .replace(/\[url=(https?:\/\/[^\]\s"]+)[^\]]*\]([\s\S]*?)\[\/url\]/gi, (_, u, t) => `\u0001${t.trim() || u}\u0002(${u})`).replace(/\[\*\]/g, '\n• ').replace(/\[\/?(?:p|list|olist|\*|quote|table|tr|td|th)(?:=[^\]]*)?\]/gi, '\n')
      .replace(/\[[^\]\n]{1,40}\]/g, '').replace(/\u0001/g, '[').replace(/\u0002/g, ']').replace(/•\s+/g, '• ').replace(/\n+(?=• )/g, '\n').replace(/\*\*\s*\*\*/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (s.length <= max) return s;
    const cut = s.slice(0, s.lastIndexOf('\n', max) > max * 0.6 ? s.lastIndexOf('\n', max) : max);
    return `${cut}${(cut.match(/\*\*/g) ?? []).length % 2 ? '**' : ''}\n…`;
  }
  const card = (g, n, ping) => v2.msg(v2.card({ color: v2.hex(g.color), parts: [
    image(n.body) ? v2.gallery(image(n.body)) : null,
    v2.text(`${ping ? `<@&${ping}>\n` : ''}## 🛠️ ${g.name} · ${n.title}\n-# <t:${n.at}:f>`), v2.text(markdown(n.body) || '…'), v2.row(v2.button(n.url, T('Read on Steam', 'Lire sur Steam'))),
  ] }), { roles: ping ? [ping] : [] });
  const appOf = (s) => /(?:app\/)?(\d{1,10})/.exec(s)?.[1];

  return {
    schema: z.object({
      onlyPatches: z.boolean().default(true),
      games: z.array(z.object({ key: z.string().regex(/^[a-z0-9]{2,12}$/), name: z.string().trim().min(1).max(80), app: z.string().trim().max(200).refine((s) => !!appOf(s), 'a Steam store link or a number'), channel: snowflake.nullable().default(null), pingRole: snowflake.nullable().default(null), color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#0ea5e9') })).max(25).default([]),
    }),
    fields: [
      { key: 'onlyPatches', type: 'bool', label: { en: 'Only patch notes (off = every announcement)', fr: 'Seulement les notes de mise à jour (désactivé = toutes les annonces)' } },
      { key: 'games', type: 'list', idKey: 'key', itemLabel: 'name', max: 25, label: { en: 'Steam games', fr: 'Jeux Steam' }, addLabel: { en: 'Add a game', fr: 'Ajouter un jeu' }, blank: { name: '', app: '', channel: null, pingRole: null, color: '#0ea5e9' },
        fields: [
          { key: 'name', type: 'text', label: { en: 'Name', fr: 'Nom' } },
          { key: 'app', type: 'text', label: { en: 'Steam store link of the game', fr: 'Lien du jeu dans la boutique Steam' }, help: { en: 'Like https://store.steampowered.com/app/730', fr: 'Comme https://store.steampowered.com/app/730' } },
          { key: 'channel', type: 'channel', label: { en: 'Channel', fr: 'Salon' } },
          { key: 'pingRole', type: 'role', label: { en: 'Role to ping', fr: 'Rôle à mentionner' } },
          { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
        ] },
    ],
    actions: [{
      key: 'last', channel: true, label: { en: 'Post the latest note of a game', fr: "Publier la dernière note d'un jeu" },
      fields: [{ key: 'game', type: 'select', default: '', label: { en: 'Game', fr: 'Jeu' }, from: { list: 'games', value: 'key', label: 'name' } }],
      async run({ cfg, body, channel }) {
        const g = cfg.games.find((x) => x.key === body.game);
        if (!g) throw new Error(T('Pick a game.', 'Choisis un jeu.'));
        const n = (await news(appOf(g.app))).find((x) => x.patch || !cfg.onlyPatches);
        if (!n) throw new Error(T('This game has no recent note.', "Ce jeu n'a aucune note récente."));
        await channel.send(card(g, n));
      },
    }],
    tables: ['patchnotes_seen'],
    migrations: ['CREATE TABLE patchnotes_seen (guild_id TEXT NOT NULL, app_id TEXT NOT NULL, last_at INTEGER NOT NULL, PRIMARY KEY (guild_id, app_id));'],
    jobs: [{
      every: 15 * 60_000,
      async run({ cfg, guildId }) {
        for (const g of cfg.games.filter((x) => x.channel)) {
          const app = appOf(g.app);
          const list = await news(app).catch(() => []);
          if (!list.length) continue;
          const seen = db.get('SELECT last_at FROM patchnotes_seen WHERE guild_id = ? AND app_id = ?', guildId, app)?.last_at;
          // First look: remember where we are, old notes are not news.
          const fresh = seen === undefined ? [] : list.filter((n) => n.at > seen && (n.patch || !cfg.onlyPatches)).slice(0, 3).reverse();
          for (const n of fresh) await send(guildId, g.channel, card(g, n, g.pingRole));
          db.run('INSERT INTO patchnotes_seen (guild_id, app_id, last_at) VALUES (?, ?, ?) ON CONFLICT(guild_id, app_id) DO UPDATE SET last_at = excluded.last_at', guildId, app, Math.max(...list.map((n) => n.at), seen ?? 0));
        }
      },
    }],
  };
};
