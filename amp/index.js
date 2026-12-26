export default ({ z, db, tr, now, v2, http, posts, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const ACTIONS = { start: 'StartInstance', stop: 'StopInstance', restart: 'RestartInstance' };

  // ---- CubeCoders AMP API. One session per panel login, renewed only when AMP refuses it. ----
  const sessions = new Map();
  const post = async (cfg, method, body) => {
    const res = await http.request(`${http.checkUrl(cfg.url).origin}/API/${method}`, { method: 'POST', body, timeout: 15_000, maxBytes: 8 * 1024 * 1024 });
    let json = null;
    try { json = JSON.parse(res.text); } catch { /* not AMP: handled below */ }
    return { status: res.status, json };
  };
  async function login(cfg) {
    const { json } = await post(cfg, 'Core/Login', { username: cfg.username, password: cfg.password, token: '', rememberMe: false });
    if (!json) throw new Error(T('This address does not answer like an AMP panel.', "Cette adresse ne répond pas comme un panneau AMP."));
    if (!json.success || !json.sessionID) throw new Error(T('AMP refused the user name or password.', "AMP a refusé le nom d'utilisateur ou le mot de passe."));
    sessions.set(`${cfg.url} ${cfg.username}`, json.sessionID);
    return json.sessionID;
  }
  async function call(cfg, method, args = {}) {
    if (!cfg.url || !cfg.username || !cfg.password) throw new Error(T('Fill in the panel address, user name and password first.', "Remplis d'abord l'adresse du panneau, le nom d'utilisateur et le mot de passe."));
    for (let n = 0; n < 2; n++) {
      const sid = (n === 0 && sessions.get(`${cfg.url} ${cfg.username}`)) || (await login(cfg));
      const { status, json } = await post(cfg, method, { ...args, SESSIONID: sid });
      if (status === 401 || status === 403 || (json && !Array.isArray(json) && json.Title === 'Unauthorized Access')) { sessions.delete(`${cfg.url} ${cfg.username}`); continue; }
      if (status !== 200) throw new Error(`AMP: HTTP ${status}`);
      return json;
    }
    throw new Error(T('AMP does not allow this account to do that.', "AMP ne permet pas à ce compte de faire cela."));
  }
  const clean = (s, n) => String(s ?? '').replace(/[\x00-\x1f`*_~|<>@]/g, ' ').trim().slice(0, n);
  const list = (s) => s.split('\n').map((l) => l.trim().toLowerCase()).filter(Boolean);
  async function servers(cfg) {
    const targets = await call(cfg, 'ADSModule/GetInstances', { ForceIncludeSelf: false });
    const only = list(cfg.only);
    return (Array.isArray(targets) ? targets : []).flatMap((t) => t.AvailableInstances ?? [])
      .filter((i) => i.Module !== 'ADSModule' && i.ModuleDisplayName && (!only.length || only.includes(String(i.InstanceName).toLowerCase()) || only.includes(String(i.FriendlyName).toLowerCase())))
      .slice(0, 15).map((i) => {
        const users = i.Metrics?.['Active Users'];
        const state = i.Suspended ? '🔴' : i.AppState === 20 ? '🟢' : i.AppState === 0 && !i.Running ? '🔴' : i.AppState === 100 ? '🔴' : '🟡';
        return { id: i.InstanceName, name: clean(i.FriendlyName || i.InstanceName, 60), game: clean(i.ModuleDisplayName, 40), state, players: Number(users?.RawValue) || 0, max: Number(users?.MaxValue) || 0, cpu: i.Metrics?.['CPU Usage']?.Percent, ram: i.Metrics?.['Memory Usage']?.Percent };
      });
  }
  function board(cfg, rows) {
    const line = (s) => `${s.state} **${s.name}** · ${s.game}\n-# ${s.state === '🟢' ? `👥 ${s.players}${s.max ? `/${s.max}` : ''}${cfg.resources ? ` · CPU ${s.cpu ?? '?'} % · RAM ${s.ram ?? '?'} %` : ''}` : s.state === '🟡' ? T('starting or stopping', 'en démarrage ou en arrêt') : T('offline', 'hors ligne')}`;
    return v2.msg(v2.card({ color: rows.some((r) => r.state === '🟢') ? 0x23a559 : 0xf23f43, parts: [
      v2.text(`## 🖥️ ${cfg.title}`), v2.sep(), v2.text(rows.map(line).join('\n') || T('No server found on this panel.', 'Aucun serveur trouvé sur ce panneau.')), v2.sep(),
      v2.text(`-# ${T('Updated', 'Mis à jour')} <t:${now()}:R>`),
      cfg.controlRoles.length && rows.length ? v2.row(v2.button('amp:menu', T('Manage', 'Gérer'), 'secondary', '⚙️')) : null,
    ] }));
  }
  const last = new Map();

  return {
    schema: z.object({
      url: z.string().trim().max(200).default(''),
      username: z.string().trim().max(100).default(''),
      password: z.string().max(200).default(''),
      title: z.string().trim().min(1).max(80).default(() => tr({ en: 'Our servers' })),
      only: z.string().max(1000).default(''),
      resources: z.boolean().default(false),
      alertChannel: snowflake.nullable().default(null),
      controlRoles: z.array(snowflake).max(10).default([]),
    }),
    fields: [
      { key: 'url', type: 'text', label: { en: 'AMP panel address', fr: 'Adresse du panneau AMP' }, help: { en: 'Public address, like https://panel.example.com:8080. A local address must be listed in LOCAL_HOSTS (.env).', fr: 'Adresse publique, comme https://panel.example.com:8080. Une adresse locale doit être inscrite dans LOCAL_HOSTS (.env).' } },
      { key: 'username', type: 'text', label: { en: 'AMP user name', fr: "Nom d'utilisateur AMP" }, help: { en: 'Create an account just for the bot, with only the rights it needs.', fr: "Crée un compte juste pour le bot, avec seulement les droits qu'il lui faut." } },
      { key: 'password', type: 'secret', label: { en: 'AMP password', fr: 'Mot de passe AMP' } },
      { key: 'title', type: 'text', label: { en: 'Title of the board', fr: 'Titre du tableau' } },
      { key: 'only', type: 'textarea', label: { en: 'Servers to show, one name per line (empty = all)', fr: 'Serveurs à afficher, un nom par ligne (vide = tous)' } },
      { key: 'resources', type: 'bool', label: { en: 'Show CPU and memory', fr: 'Afficher le processeur et la mémoire' } },
      { key: 'alertChannel', type: 'channel', label: { en: 'Channel for online / offline alerts', fr: 'Salon des alertes en ligne / hors ligne' } },
      { key: 'controlRoles', type: 'roles', label: { en: 'Roles that can start, stop and restart servers', fr: 'Rôles qui peuvent démarrer, arrêter et redémarrer les serveurs' } },
    ],
    actions: [{
      key: 'board', channel: true,
      label: { en: 'Post the live status board', fr: "Publier le tableau d'état en direct" },
      help: { en: 'Refreshes itself every minute.', fr: 'Se met à jour toutes les minutes.' },
      async run({ cfg, publish }) { await publish(board(cfg, await servers(cfg))); },
    }],
    jobs: [{
      every: 60_000,
      async run({ cfg, guildId }) {
        if (!cfg.url || !cfg.password) return;
        const rows = await servers(cfg);
        await posts.refresh(guildId, 'board', board(cfg, rows));
        const before = last.get(guildId);
        last.set(guildId, new Map(rows.map((r) => [r.id, r.state])));
        if (!before || !cfg.alertChannel) return;
        for (const r of rows) {
          const old = before.get(r.id);
          if (old && old !== r.state && r.state !== '🟡') await send(guildId, cfg.alertChannel, v2.msg(v2.card({ color: r.state === '🟢' ? 0x23a559 : 0xf23f43, parts: [v2.text(`${r.state} **${r.name}** ${r.state === '🟢' ? T('is online.', 'est en ligne.') : T('is offline.', 'est hors ligne.')}`)] })));
          // Keep the last settled state, so "starting" between two states still ends in one alert.
          if (r.state === '🟡' && old) last.get(guildId).set(r.id, old);
        }
      },
    }],
    async interactions(i, { cfg, args: [what, action] }) {
      if (!cfg.controlRoles.some((r) => i.member.roles.cache.has(r))) return i.reply({ content: T('You cannot manage the servers.', 'Tu ne peux pas gérer les serveurs.'), flags: 64 });
      if (what === 'menu') {
        return i.reply(v2.msg(v2.card({ parts: [v2.text(`### ⚙️ ${T('What do you want to do?', 'Que veux-tu faire ?')}`), v2.row(v2.button('amp:pick:start', T('Start', 'Démarrer'), 'success'), v2.button('amp:pick:restart', T('Restart', 'Redémarrer'), 'primary'), v2.button('amp:pick:stop', T('Stop', 'Arrêter'), 'danger'))] }), { ephemeral: true }));
      }
      if (!Object.hasOwn(ACTIONS, action)) return;
      await i.deferUpdate();
      const rows = await servers(cfg);
      if (what === 'pick') {
        const menu = { type: 1, components: [{ type: 3, custom_id: `amp:do:${action}`, placeholder: T('Pick a server', 'Choisis un serveur'), options: rows.map((r) => ({ label: r.name, value: String(r.id).slice(0, 100) })) }] };
        return i.editReply({ components: [v2.text(`### ${T('Which server?', 'Quel serveur ?')}`), menu], flags: 32768 });
      }
      const target = rows.find((r) => r.id === i.values?.[0]);
      if (!target) return;
      const res = await call(cfg, `ADSModule/${ACTIONS[action]}`, { InstanceName: target.id });
      const ok = !(res && res.Status === false);
      await i.editReply({ components: [v2.text(ok ? `✅ **${target.name}** · ${action}` : `❌ ${clean(res.Reason, 200)}`)], flags: 32768 });
      if (ok) await send(i.guildId, cfg.alertChannel, { content: `⚙️ ${i.user} · ${action} · **${target.name}**`, allowedMentions: { parse: [] } });
    },
  };
};
