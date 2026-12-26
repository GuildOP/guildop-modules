export default ({ z, discord, client, db, tr, now, v2, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { SlashCommandBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  // Repairs: level needed, minutes, pay, XP. A better garage repairs more cars at once, better tools go faster.
  const JOBS = [
    ['oil', '🛢️', 'Oil change', "Vidange", 1, 5, 30, 3], ['tires', '🛞', 'New tires', 'Pneus neufs', 2, 12, 75, 7], ['brakes', '🛑', 'Brakes', 'Freins', 4, 30, 200, 16],
    ['paint', '🎨', 'Full paint', 'Peinture complète', 6, 60, 430, 30], ['gearbox', '⚙️', 'Gearbox', 'Boîte de vitesses', 9, 150, 1150, 70], ['engine', '🏎️', 'Engine rebuild', 'Moteur refait', 13, 360, 3000, 160],
  ].map(([id, emoji, en, fr, level, minutes, pay, xp]) => ({ id, emoji, name: { en, fr }, level, minutes, pay, xp }));
  const job = (id) => JOBS.find((j) => j.id === id);
  const levelOf = (xp) => Math.floor(Math.sqrt(xp / 15)) + 1;
  const cost = { bays: (n) => 250 * 3 ** (n - 1), tools: (n) => 200 * 2 ** n };
  const MAX = { bays: 5, tools: 10 };
  const seconds = (j, p, cfg) => Math.max(30, Math.round(j.minutes * 60 * 0.93 ** p.tools * 100 / cfg.speedPercent));
  const load = (g, u) => {
    db.run('INSERT OR IGNORE INTO mechanic (guild_id, user_id) VALUES (?, ?)', g, u);
    return { ...db.get('SELECT * FROM mechanic WHERE guild_id = ? AND user_id = ?', g, u), cars: db.all('SELECT id, job, ready_at FROM mechanic_jobs WHERE guild_id = ? AND user_id = ? ORDER BY ready_at', g, u) };
  };

  function view(p, cfg, note = '') {
    const level = levelOf(p.xp);
    const id = (x) => `mechanic:${p.user_id}:${x}`;
    const free = p.bays - p.cars.length;
    const lines = [...p.cars.map((c) => `${job(c.job).emoji} ${tr(job(c.job).name)} · ${c.ready_at <= now() ? `✅ ${T('done', 'terminé')}` : `<t:${c.ready_at}:R>`}`), ...Array.from({ length: free }, () => `⬜ ${T('Free bay', 'Baie libre')}`)];
    const offers = JOBS.filter((j) => j.level <= level).slice(-5);
    return v2.msg(v2.card({ color: 0x0ea5e9, parts: [
      v2.text(`## 🔧 ${T('Your garage', 'Ton garage')}\n💵 **${p.cash}** · ⭐ ${T('Level', 'Niveau')} **${level}** (${p.xp} XP) · 🧰 ${T('Tools', 'Outils')} **${p.tools}**${note ? `\n> ${note}` : ''}`), v2.sep(), v2.text(lines.join('\n')),
      free ? v2.text(`-# ${T('Take a car:', 'Prends une auto :')} ${offers.map((j) => `${j.emoji} ${Math.round(seconds(j, p, cfg) / 60)} min, ${Math.round(j.pay * cfg.payPercent / 100)} 💵`).join(' · ')}`) : null,
      free ? v2.row(offers.map((j) => v2.button(id(`take:${j.id}`), tr(j.name), 'primary', j.emoji))) : null,
      v2.row(v2.button(id('collect'), T('Hand over the cars', 'Remettre les autos'), 'success', '🔑').setDisabled(!p.cars.some((c) => c.ready_at <= now())), v2.button(id('refresh'), T('Refresh', 'Actualiser'), 'secondary', '🔄'), v2.button(id('top'), T('Ranking', 'Classement'), 'secondary', '🏆')),
      v2.row(['bays', 'tools'].filter((k) => p[k] < MAX[k]).map((k) => v2.button(id(`buy:${k}`), `${k === 'bays' ? T('New bay', 'Nouvelle baie') : T('Better tools', 'Meilleurs outils')} · ${cost[k](p[k])} 💵`, 'secondary', k === 'bays' ? '🏗️' : '🧰').setDisabled(p.cash < cost[k](p[k]))).concat(v2.button(id('notify'), p.notify ? T('Alerts: on', 'Alertes : oui') : T('Alerts: off', 'Alertes : non'), 'secondary', '🔔'))),
    ] }), { ephemeral: true });
  }

  return {
    memberLanguage: true,
    schema: z.object({ channels: z.array(snowflake).max(25).default([]), payPercent: z.number().int().min(25).max(300).default(100), speedPercent: z.number().int().min(25).max(400).default(100) }),
    fields: [
      { key: 'channels', type: 'channels', label: { en: 'Channels where /garage works (empty = everywhere)', fr: 'Salons où /garage fonctionne (vide = partout)' } },
      { key: 'payPercent', type: 'number', label: { en: 'Pay (%, 100 = normal)', fr: 'Paie (%, 100 = normal)' } },
      { key: 'speedPercent', type: 'number', label: { en: 'Repair speed (%, 200 = twice as fast)', fr: 'Vitesse des réparations (%, 200 = deux fois plus vite)' } },
    ],
    userData: [{ table: 'mechanic', column: 'user_id', label: { en: 'Your Mechanic game', fr: 'Ta partie de Mécano' } }, { table: 'mechanic_jobs', column: 'user_id', label: { en: 'Your repairs in the Mechanic game', fr: 'Tes réparations dans le jeu Mécano' } }],
    tables: ['mechanic', 'mechanic_jobs'],
    migrations: [`CREATE TABLE mechanic (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, cash INTEGER NOT NULL DEFAULT 0, xp INTEGER NOT NULL DEFAULT 0, bays INTEGER NOT NULL DEFAULT 1, tools INTEGER NOT NULL DEFAULT 0, notify INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (guild_id, user_id));
      CREATE TABLE mechanic_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, job TEXT NOT NULL, ready_at INTEGER NOT NULL, told INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX mechanic_ready ON mechanic_jobs (guild_id, told, ready_at);`],
    commands: [{
      data: new SlashCommandBuilder().setName('garage').setDescription('Your garage: repair cars, get paid, upgrade').setDescriptionLocalizations({ fr: 'Ton garage : répare des autos, gagne ta paie, améliore-toi' }).setContexts(0),
      async execute(i, { cfg }) {
        if (cfg.channels.length && !cfg.channels.includes(i.channelId)) return i.reply({ content: `${T('Play in', 'Joue dans')} ${cfg.channels.map((c) => `<#${c}>`).join(' ')}`, flags: 64 });
        await i.reply(view(load(i.guildId, i.user.id), cfg));
      },
    }],
    async interactions(i, { cfg, args: [owner, what, key] }) {
      if (owner !== i.user.id) return i.reply({ content: T('Open your own with /garage.', 'Ouvre le tien avec /garage.'), flags: 64 });
      const [g, u] = [i.guildId, i.user.id];
      const p = load(g, u);
      const again = (note) => i.update(view(load(g, u), cfg, note));
      if (what === 'take') {
        const j = job(key);
        if (!j || j.level > levelOf(p.xp) || p.cars.length >= p.bays) return again();
        db.run('INSERT INTO mechanic_jobs (guild_id, user_id, job, ready_at) VALUES (?, ?, ?, ?)', g, u, j.id, now() + seconds(j, p, cfg));
        return again();
      }
      if (what === 'collect') {
        const done = p.cars.filter((c) => c.ready_at <= now());
        const pay = done.reduce((a, c) => a + Math.round(job(c.job).pay * cfg.payPercent / 100), 0);
        const xp = done.reduce((a, c) => a + job(c.job).xp, 0);
        db.tx(() => {
          for (const c of done) db.run('DELETE FROM mechanic_jobs WHERE id = ?', c.id);
          db.run('UPDATE mechanic SET cash = cash + ?, xp = xp + ? WHERE guild_id = ? AND user_id = ?', pay, xp, g, u);
        });
        return again(done.length ? `+${pay} 💵 · +${xp} XP` : '');
      }
      if (what === 'buy' && Object.hasOwn(MAX, key)) {
        const price = cost[key](p[key]);
        if (p[key] >= MAX[key] || p.cash < price) return again(T('Not enough cash.', "Pas assez d'argent."));
        db.run(`UPDATE mechanic SET cash = cash - ?, ${key} = ${key} + 1 WHERE guild_id = ? AND user_id = ?`, price, g, u);
        return again(T('Upgraded!', 'Amélioré !'));
      }
      if (what === 'notify') db.run('UPDATE mechanic SET notify = 1 - notify WHERE guild_id = ? AND user_id = ?', g, u);
      if (what === 'top') {
        const rows = db.all('SELECT user_id, xp, cash FROM mechanic WHERE guild_id = ? ORDER BY xp DESC LIMIT 10', g);
        return i.reply(v2.msg(v2.card({ color: 0x0ea5e9, parts: [v2.text(`## 🏆 ${T('Best mechanics', 'Meilleurs mécanos')}\n${rows.map((r, n) => `**${n + 1}.** <@${r.user_id}> · ${T('Level', 'Niveau')} ${levelOf(r.xp)} · ${r.cash} 💵`).join('\n')}`)] }), { ephemeral: true }));
      }
      return again();
    },
    jobs: [{
      every: 60_000,
      // A private message when a repair is done, only for players who asked for it.
      async run({ guildId }) {
        const rows = db.all('SELECT j.id, j.user_id, j.job FROM mechanic_jobs j JOIN mechanic m ON m.guild_id = j.guild_id AND m.user_id = j.user_id WHERE j.guild_id = ? AND j.told = 0 AND j.ready_at <= ? AND m.notify = 1 LIMIT 20', guildId, now());
        for (const r of rows) {
          db.run('UPDATE mechanic_jobs SET told = 1 WHERE id = ?', r.id);
          await client.users.fetch(r.user_id).then((x) => x.send(`🔧 ${tr(job(r.job).name)} · ${T('done. Type /garage.', 'terminé. Écris /garage.')}`)).catch(() => {});
        }
      },
    }],
  };
};
