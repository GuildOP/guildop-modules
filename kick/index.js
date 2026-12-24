import { readFileSync } from 'node:fs';

// The same file runs the twitch and the kick module (scripts/build-index.mjs copies it).
const { name: ID } = JSON.parse(readFileSync(new URL('./module.json', import.meta.url), 'utf8'));

export default ({ z, db, tr, now, v2, fill, http, send, client }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const TABLE = `${ID}_live`;

  // An app token (client credentials) lasts for weeks: kept in memory until it expires.
  const tokens = new Map();
  async function token(cfg, url) {
    const key = `${cfg.clientId} ${cfg.clientSecret}`;
    const hit = tokens.get(key);
    if (hit && hit.until > Date.now() + 60_000) return hit.value;
    const d = await http.json(url, { method: 'POST', body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: 'client_credentials' }) })
      .catch((e) => { throw new Error(e.status ? T('The client ID or secret is refused.', 'Le Client ID ou le secret est refusé.') : e.message); });
    tokens.set(key, { value: d.access_token, until: Date.now() + (d.expires_in ?? 3600) * 1000 });
    return d.access_token;
  }
  const query = (pairs) => new URLSearchParams(pairs).toString();
  const PLATFORM = {
    twitch: {
      label: 'Twitch', color: '#8b5cf6',
      async lookup(cfg, logins) {
        const headers = { 'client-id': cfg.clientId, authorization: `Bearer ${await token(cfg, 'https://id.twitch.tv/oauth2/token')}` };
        const get = async (path) => (await http.json(`https://api.twitch.tv/helix/${path}`, { headers })).data ?? [];
        const [users, streams] = await Promise.all([get(`users?${query(logins.map((l) => ['login', l]))}`), get(`streams?${query(logins.map((l) => ['user_login', l]))}`)]);
        return users.map((u) => {
          const s = streams.find((x) => x.user_login.toLowerCase() === u.login.toLowerCase());
          return { login: u.login.toLowerCase(), name: u.display_name, avatar: u.profile_image_url, url: `https://twitch.tv/${u.login}`, live: !!s, id: s?.id, title: s?.title ?? '', game: s?.game_name ?? '', viewers: s?.viewer_count ?? 0, started: s?.started_at, image: s?.thumbnail_url?.replace('{width}', '1280').replace('{height}', '720') };
        });
      },
    },
    kick: {
      label: 'Kick', color: '#53fc18',
      async lookup(cfg, slugs) {
        const headers = { authorization: `Bearer ${await token(cfg, 'https://id.kick.com/oauth/token')}` };
        const get = async (path) => (await http.json(`https://api.kick.com/public/v1/${path}`, { headers })).data ?? [];
        const channels = await get(`channels?${query(slugs.map((s) => ['slug', s]))}`);
        const ids = channels.map((c) => c.broadcaster_user_id).filter(Boolean);
        const users = ids.length ? await get(`users?${query(ids.map((x) => ['id', String(x)]))}`).catch(() => []) : [];
        return channels.map((c) => {
          const s = c.stream?.is_live ? c.stream : null;
          const u = users.find((x) => x.user_id === c.broadcaster_user_id);
          // Kick gives no stream id: the start time identifies a broadcast.
          return { login: c.slug.toLowerCase(), name: u?.name ?? c.slug, avatar: u?.profile_picture, url: `https://kick.com/${c.slug}`, live: !!s, id: s && `${c.broadcaster_user_id}:${s.start_time}`, title: c.stream_title ?? '', game: c.category?.name ?? '', viewers: s?.viewer_count ?? 0, started: s?.start_time, image: s?.thumbnail };
        });
      },
    },
  }[ID];
  const names = (cfg) => [...new Set(cfg.channels.split(/[\s,]+/).map((s) => s.replace(/^https?:\/\/(www\.)?(twitch\.tv|kick\.com)\//i, '').replace(/^@/, '').toLowerCase()).filter((s) => /^[a-z0-9_-]{2,30}$/.test(s)))].slice(0, 50);
  const https = (u) => (/^https:\/\//.test(u ?? '') ? u : null);

  function card(s, cfg, ping) {
    const intro = fill(cfg.message, { name: s.name, title: s.title, game: s.game || '—', url: s.url });
    const head = `${ping ? `<@&${ping}> ` : ''}${intro}\n## ${s.title.slice(0, 200) || s.name}\n🎮 ${s.game || '—'} · 👁️ ${s.viewers}${s.started ? ` · <t:${Math.floor(Date.parse(s.started) / 1000)}:R>` : ''}`;
    return v2.msg(v2.card({ color: v2.hex(cfg.color), parts: [
      https(s.avatar) ? v2.section(head, v2.thumb(s.avatar)) : v2.text(head),
      // The picture changes during the stream, so the address does too, or Discord shows the old one.
      https(s.image) ? v2.gallery(`${s.image}${s.image.includes('?') ? '&' : '?'}t=${Math.floor(now() / 300)}`) : null,
      v2.row(v2.button(s.url, T('Watch', 'Regarder'))),
    ] }), { roles: ping ? [ping] : [] });
  }
  const over = (row, cfg) => v2.msg(v2.card({ color: 0x4e5058, parts: [v2.text(`### ⚫ ${row.name} · ${T('stream ended', 'diffusion terminée')}\n${row.title}\n-# ${T('Lasted', 'Durée')} ${Math.max(1, Math.round((now() - row.started_at) / 60))} min · ${row.peak} ${T('viewers at most', 'spectateurs au maximum')}`), v2.row(v2.button(row.url, PLATFORM.label))] }));

  return {
    schema: z.object({
      clientId: z.string().trim().max(100).default(''), clientSecret: z.string().trim().max(200).default(''),
      channels: z.string().max(2000).default(''), channel: snowflake.nullable().default(null), pingRole: snowflake.nullable().default(null),
      message: z.string().max(500).default('🔴 **{name}** is live!'), onEnd: z.enum(['edit', 'delete', 'keep']).default('edit'), color: z.string().regex(/^#[0-9a-f]{6}$/i).default(PLATFORM.color),
    }),
    fields: [
      { key: 'channels', type: 'textarea', label: { en: `${PLATFORM.label} channels, one per line (50 at most)`, fr: `Chaînes ${PLATFORM.label}, une par ligne (50 au maximum)` } },
      { key: 'channel', type: 'channel', label: { en: 'Discord channel for the alerts', fr: 'Salon Discord des alertes' } },
      { key: 'pingRole', type: 'role', label: { en: 'Role to ping', fr: 'Rôle à mentionner' } },
      { key: 'message', type: 'textarea', label: { en: 'Message', fr: 'Message' }, help: { en: '{name} {title} {game} {url}', fr: '{name} {title} {game} {url}' } },
      { key: 'onEnd', type: 'select', label: { en: 'When the stream ends', fr: 'À la fin de la diffusion' }, options: [{ value: 'edit', label: { en: 'Turn the alert into a summary', fr: "Changer l'alerte en résumé" } }, { value: 'delete', label: { en: 'Delete the alert', fr: "Supprimer l'alerte" } }, { value: 'keep', label: { en: 'Leave it', fr: 'La laisser' } }] },
      { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
      { type: 'group', label: { en: 'API key', fr: 'Clé API' }, help: { en: `Free. Create an application in the ${PLATFORM.label} developer console, then copy its Client ID and Client Secret here. The secret is encrypted.`, fr: `Gratuit. Crée une application dans la console développeur de ${PLATFORM.label}, puis copie ici son Client ID et son Client Secret. Le secret est chiffré.` } },
      { key: 'clientId', type: 'text', label: { en: 'Client ID', fr: 'Client ID' } },
      { key: 'clientSecret', type: 'secret', label: { en: 'Client Secret', fr: 'Client Secret' } },
    ],
    actions: [{
      key: 'check', label: { en: 'Check the key and the channels', fr: 'Vérifier la clé et les chaînes' },
      async run({ cfg }) {
        const want = names(cfg);
        if (!cfg.clientId || !cfg.clientSecret) throw new Error(T('Fill in the API key first.', "Remplis d'abord la clé API."));
        if (!want.length) throw new Error(T('Write at least one channel.', 'Écris au moins une chaîne.'));
        const got = await PLATFORM.lookup(cfg, want);
        const missing = want.filter((w) => !got.some((g) => g.login === w));
        return { message: `${got.length} OK · ${got.filter((g) => g.live).length} ${T('live now', 'en direct')}${missing.length ? ` · ${T('not found', 'introuvables')}: ${missing.join(', ')}` : ''}` };
      },
    }],
    tables: [TABLE],
    migrations: [`CREATE TABLE ${TABLE} (guild_id TEXT NOT NULL, login TEXT NOT NULL, stream_id TEXT NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', channel_id TEXT NOT NULL, message_id TEXT NOT NULL, started_at INTEGER NOT NULL, peak INTEGER NOT NULL DEFAULT 0, misses INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (guild_id, login));`],
    jobs: [{
      every: 90_000,
      async run({ cfg, guildId }) {
        const want = names(cfg);
        if (!cfg.clientId || !cfg.clientSecret || !cfg.channel || !want.length) return;
        const list = await PLATFORM.lookup(cfg, want);
        const rows = new Map(db.all(`SELECT * FROM ${TABLE} WHERE guild_id = ?`, guildId).map((r) => [r.login, r]));
        const message = (r) => client.guilds.cache.get(guildId)?.channels.cache.get(r.channel_id)?.messages;
        for (const s of list) {
          const row = rows.get(s.login);
          if (s.live) {
            rows.delete(s.login);
            if (row && (row.stream_id === s.id || row.misses)) {
              // The same stream, or one that dropped for a minute and came back: no second alert.
              db.run(`UPDATE ${TABLE} SET stream_id = ?, title = ?, peak = MAX(peak, ?), misses = 0 WHERE guild_id = ? AND login = ?`, s.id, s.title.slice(0, 200), s.viewers, guildId, s.login);
              await message(row)?.edit(row.message_id, card(s, cfg)).catch(() => {});
              continue;
            }
            const sent = await send(guildId, cfg.channel, card(s, cfg, cfg.pingRole));
            if (sent) db.run(`INSERT OR REPLACE INTO ${TABLE} (guild_id, login, stream_id, name, url, title, channel_id, message_id, started_at, peak) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, guildId, s.login, s.id, s.name, s.url, s.title.slice(0, 200), sent.channelId, sent.id, Math.floor((Date.parse(s.started) || Date.now()) / 1000), s.viewers);
          }
        }
        // Whoever is left is offline. Three checks in a row before the stream is called over.
        for (const row of rows.values()) {
          if (row.misses < 2) { db.run(`UPDATE ${TABLE} SET misses = misses + 1 WHERE guild_id = ? AND login = ?`, guildId, row.login); continue; }
          if (cfg.onEnd === 'edit') await message(row)?.edit(row.message_id, over(row, cfg)).catch(() => {});
          if (cfg.onEnd === 'delete') await message(row)?.delete(row.message_id).catch(() => {});
          db.run(`DELETE FROM ${TABLE} WHERE guild_id = ? AND login = ?`, guildId, row.login);
        }
      },
    }],
  };
};
