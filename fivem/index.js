import { readFileSync } from 'node:fs';

// The same file runs the fivem and the redm module (scripts/build-index.mjs copies it): only the name differs.
const { name: ID } = JSON.parse(readFileSync(new URL('./module.json', import.meta.url), 'utf8'));
const BRAND = { fivem: { label: 'FiveM', color: '#f97316', emoji: '🚗' }, redm: { label: 'RedM', color: '#b91c1c', emoji: '🐎' } }[ID];

export default ({ z, tr, now, v2, http, posts, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const clean = (s, n) => String(s ?? '').replace(/\^\d/g, '').replace(/[`*_~|<>@\x00-\x1f]/g, ' ').trim().slice(0, n);
  const state = new Map(); // guild -> { online, misses }

  // Two ways to reach a server: its cfx.re join code, or its public address (ip:port). Both are public pages.
  async function status(cfg) {
    const code = /^(?:https?:\/\/)?(?:cfx\.re\/join\/)?([a-z0-9]{6,8})$/i.exec(cfg.server)?.[1];
    if (code) {
      const { Data: d } = await http.json(`https://servers-frontend.fivem.net/api/servers/single/${code}`, { headers: { 'user-agent': 'Mozilla/5.0 GuildOP' } });
      return { name: clean(d.vars?.sv_projectName || d.hostname, 80), players: d.clients ?? 0, max: d.sv_maxclients ?? d.svMaxclients ?? 0, names: (d.players ?? []).map((p) => clean(p.name, 32)) };
    }
    const base = `http://${cfg.server.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
    const dyn = await http.json(`${base}/dynamic.json`, { timeout: 8000 });
    const list = cfg.names ? await http.json(`${base}/players.json`, { timeout: 8000 }).catch(() => []) : [];
    return { name: clean(dyn.hostname, 80), players: Number(dyn.clients) || 0, max: Number(dyn.sv_maxclients) || 0, names: (Array.isArray(list) ? list : []).map((p) => clean(p.name, 32)) };
  }

  function board(cfg, s) {
    const code = /cfx\.re\/join\/[a-z0-9]+/i.exec(cfg.server)?.[0];
    const join = code ? `https://${code}` : cfg.join;
    const pct = s?.max ? Math.min(12, Math.round((s.players / s.max) * 12)) : 0;
    const names = s && cfg.names ? s.names.filter(Boolean).slice(0, 40).join(', ') : '';
    return v2.msg(v2.card({ color: s ? v2.hex(cfg.color) : 0xf23f43, parts: [
      cfg.image ? v2.gallery(cfg.image) : null,
      v2.text(`## ${BRAND.emoji} ${cfg.title || s?.name || BRAND.label}\n${s ? `🟢 ${T('Online', 'En ligne')}` : `🔴 ${T('Offline', 'Hors ligne')}`}`),
      s ? v2.text(`### 👥 ${s.players} / ${s.max}\n${v2.bar ? v2.bar(s.players, s.max, { after: '' }) : `${'▰'.repeat(pct)}${'▱'.repeat(12 - pct)}`}`) : null,
      names ? v2.text(`-# ${names}`) : null, v2.sep(),
      v2.text(`-# ${T('Updated', 'Mis à jour')} <t:${now()}:R>`),
      join ? v2.row(v2.button(join, T('Join', 'Rejoindre'))) : null,
    ] }));
  }

  return {
    schema: z.object({
      server: z.string().trim().max(200).regex(/^(https?:\/\/)?[a-z0-9.\-/]*(:\d{1,5})?\/?$/i).default(''),
      title: z.string().trim().max(80).default(''),
      names: z.boolean().default(false),
      join: z.string().trim().max(300).regex(/^https:\/\/\S+$/).or(z.literal('')).default(''),
      image: z.string().trim().max(400).regex(/^https:\/\/\S+$/).or(z.literal('')).default(''),
      color: z.string().regex(/^#[0-9a-f]{6}$/i).default(BRAND.color),
      alertChannel: snowflake.nullable().default(null),
      alertRole: snowflake.nullable().default(null),
    }),
    fields: [
      { key: 'server', type: 'text', label: { en: 'Join code or address', fr: 'Code de connexion ou adresse' }, help: { en: 'cfx.re/join/abc123, or the public address like 203.0.113.5:30120 (a local one must be listed in LOCAL_HOSTS, .env)', fr: "cfx.re/join/abc123, ou l'adresse publique comme 203.0.113.5:30120 (une adresse locale doit être dans LOCAL_HOSTS, .env)" } },
      { key: 'title', type: 'text', label: { en: 'Title (empty = name of the server)', fr: 'Titre (vide = nom du serveur)' } },
      { key: 'names', type: 'bool', label: { en: 'Show the names of the players', fr: 'Afficher le nom des joueurs' }, help: { en: 'Tell your players: their game name becomes visible in Discord.', fr: 'Avise tes joueurs : leur nom en jeu devient visible sur Discord.' } },
      { key: 'join', type: 'text', label: { en: 'Link of the Join button (https, not needed with a cfx.re code)', fr: 'Lien du bouton Rejoindre (https, inutile avec un code cfx.re)' } },
      { key: 'image', type: 'text', label: { en: 'Banner (https)', fr: 'Bannière (https)' } },
      { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
      { key: 'alertChannel', type: 'channel', label: { en: 'Channel for online / offline alerts', fr: 'Salon des alertes en ligne / hors ligne' } },
      { key: 'alertRole', type: 'role', label: { en: 'Role to ping when it goes offline', fr: 'Rôle à mentionner quand il tombe' } },
    ],
    actions: [{
      key: 'board', channel: true, label: { en: 'Post the live status board', fr: "Publier le tableau d'état en direct" }, help: { en: 'Refreshes itself every minute.', fr: 'Se met à jour toutes les minutes.' },
      async run({ cfg, publish }) {
        if (!cfg.server) throw new Error(T('Write the address of your server first.', "Écris d'abord l'adresse de ton serveur."));
        let s = null, err = null;
        try { s = await status(cfg); } catch (e) { err = e; }
        await publish(board(cfg, s));
        if (err) return { message: `${T('Posted, but the server does not answer', 'Publié, mais le serveur ne répond pas')}: ${err.message}` };
      },
    }],
    jobs: [{
      every: 60_000,
      async run({ cfg, guildId }) {
        if (!cfg.server) return;
        const s = await status(cfg).catch(() => null);
        const st = state.get(guildId) ?? { online: null, misses: 0 };
        st.misses = s ? 0 : st.misses + 1;
        // One missed answer is a hiccup, not an outage: wait for three.
        const online = s ? true : st.misses >= 3 ? false : st.online;
        const changed = st.online !== null && online !== st.online;
        st.online = online;
        state.set(guildId, st);
        if (s || online === false) await posts.refresh(guildId, 'board', board(cfg, s));
        if (changed) {
          const role = !online && cfg.alertRole;
          await send(guildId, cfg.alertChannel, v2.msg(v2.card({ color: online ? 0x23a559 : 0xf23f43, parts: [v2.text(`${role ? `<@&${role}> ` : ''}${online ? `🟢 ${T('The server is back online.', 'Le serveur est de retour en ligne.')}` : `🔴 ${T('The server no longer answers.', 'Le serveur ne répond plus.')}`}`)] }), { roles: role ? [role] : [] }));
        }
      },
    }],
  };
};
