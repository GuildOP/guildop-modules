export default ({ z, db, tr, now, v2, http, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const STORES = [['epic', 'Epic Games', '⬛'], ['steam', 'Steam', '🟦'], ['gog', 'GOG', '🟪'], ['ubisoft', 'Ubisoft', '🌀'], ['itch', 'itch.io', '🟥']];
  const utc = (v) => { const t = /^\d{4}-/.test(v ?? '') ? Date.parse(`${v.replace(' ', 'T')}Z`) : NaN; return Number.isNaN(t) ? null : Math.floor(t / 1000); };

  // Offers come from GamerPower's public list. One download serves every server of the bot for ten minutes.
  let cache = { at: 0, list: [] };
  async function offers() {
    if (Date.now() - cache.at < 600_000) return cache.list;
    const res = await http.request('https://www.gamerpower.com/api/giveaways', { timeout: 15_000 });
    if (res.status !== 201 && !res.ok) throw new Error(`GamerPower: HTTP ${res.status}`);
    const raw = res.status === 201 ? [] : JSON.parse(res.text);
    const list = (Array.isArray(raw) ? raw : []).filter((o) => o.status === 'Active').map((o) => ({
      id: o.id, type: String(o.type).toLowerCase(), ends: utc(o.end_date), store: STORES.find(([k]) => new RegExp(k, 'i').test(o.platforms ?? ''))?.[0] ?? 'other',
      title: String(o.title).replace(/\s*(\([^)]*\)\s*)?giveaway\s*$/i, '').trim().slice(0, 150), worth: o.worth && o.worth !== 'N/A' ? o.worth : null, image: /^https:/.test(o.image ?? '') ? o.image : null, url: o.open_giveaway_url || o.gamerpower_url,
    })).filter((o) => (!o.ends || o.ends > now()) && /^https:/.test(o.url ?? ''));
    cache = { at: Date.now(), list };
    return list;
  }
  const wanted = (o, cfg) => (o.type === 'game' || (cfg.dlc && o.type === 'dlc')) && cfg[o.store];
  const card = (o, cfg, ping) => {
    const store = STORES.find(([k]) => k === o.store);
    return v2.msg(v2.card({ color: v2.hex(cfg.color), parts: [
      o.image ? v2.gallery(o.image) : null,
      v2.text(`${ping ? `<@&${ping}>\n` : ''}## 🎁 ${o.title}\n${o.worth ? `~~${o.worth}~~ ` : ''}**${T('Free', 'Gratuit')}**${store ? ` · ${store[2]} ${store[1]}` : ''}${o.ends ? `\n${T('Until', "Jusqu'au")} <t:${o.ends}:f>` : ''}`),
      v2.row(v2.button(o.url, T('Get it', "L'obtenir"))), v2.text('-# GamerPower'),
    ] }), { roles: ping ? [ping] : [] });
  };

  return {
    schema: z.object({
      channel: snowflake.nullable().default(null), pingRole: snowflake.nullable().default(null), dlc: z.boolean().default(false), color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#10b981'),
      ...Object.fromEntries(STORES.map(([k]) => [k, z.boolean().default(true)])), other: z.boolean().default(false),
    }),
    fields: [
      { key: 'channel', type: 'channel', label: { en: 'Channel', fr: 'Salon' } },
      { key: 'pingRole', type: 'role', label: { en: 'Role to ping', fr: 'Rôle à mentionner' } },
      { key: 'dlc', type: 'bool', label: { en: 'Also free add-ons (DLC)', fr: 'Aussi les extensions gratuites (DLC)' } },
      ...STORES.map(([key, name]) => ({ key, type: 'bool', label: { en: name, fr: name } })),
      { key: 'other', type: 'bool', label: { en: 'Other stores', fr: 'Autres boutiques' } },
      { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
    ],
    actions: [{
      key: 'now', channel: true, label: { en: 'Post the free games of the moment', fr: 'Publier les jeux gratuits du moment' },
      async run({ cfg, channel }) {
        const list = (await offers()).filter((o) => wanted(o, cfg)).slice(0, 5);
        for (const o of list) await channel.send(card(o, cfg));
        return { message: `${list.length}` };
      },
    }],
    tables: ['freegames_seen'],
    migrations: ['CREATE TABLE freegames_seen (guild_id TEXT NOT NULL, offer_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (guild_id, offer_id));'],
    jobs: [{
      every: 15 * 60_000,
      async run({ cfg, guildId }) {
        if (!cfg.channel) return;
        const list = await offers();
        // First run: what is already out there is not news.
        const first = !db.get('SELECT 1 FROM freegames_seen WHERE guild_id = ? LIMIT 1', guildId);
        let posted = 0;
        for (const o of list) {
          if (db.get('SELECT 1 FROM freegames_seen WHERE guild_id = ? AND offer_id = ?', guildId, o.id)) { db.run('UPDATE freegames_seen SET at = ? WHERE guild_id = ? AND offer_id = ?', now(), guildId, o.id); continue; }
          if (!first && wanted(o, cfg)) { if (posted >= 5 || !await send(guildId, cfg.channel, card(o, cfg, cfg.pingRole))) continue; posted++; }
          db.run('INSERT INTO freegames_seen (guild_id, offer_id, at) VALUES (?, ?, ?)', guildId, o.id, now());
        }
        db.run('DELETE FROM freegames_seen WHERE guild_id = ? AND at < ?', guildId, now() - 60 * 86400);
      },
    }],
  };
};
