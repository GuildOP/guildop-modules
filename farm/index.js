export default ({ fill, z, discord, db, tr, now, v2, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { SlashCommandBuilder, StringSelectMenuBuilder, ActionRowBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  // id, emoji, names, level needed, seed price, sale price, minutes to grow, XP
  const CROPS = [
    ['wheat', '🌾', 'Wheat', 'Blé', 1, 5, 9, 5, 2], ['carrot', '🥕', 'Carrot', 'Carotte', 2, 12, 23, 15, 4], ['potato', '🥔', 'Potato', 'Patate', 3, 25, 50, 30, 7],
    ['corn', '🌽', 'Corn', 'Maïs', 5, 45, 98, 60, 12], ['tomato', '🍅', 'Tomato', 'Tomate', 7, 80, 180, 120, 20], ['strawberry', '🍓', 'Strawberry', 'Fraise', 10, 140, 330, 240, 34],
    ['pumpkin', '🎃', 'Pumpkin', 'Citrouille', 14, 260, 640, 480, 60], ['grape', '🍇', 'Grapes', 'Raisin', 18, 420, 1080, 720, 90],
  ].map(([id, emoji, en, fr, level, seed, sale, minutes, xp]) => ({ id, emoji, name: { en, fr }, level, seed, sale, minutes, xp }));
  const crop = (id) => CROPS.find((c) => c.id === id);
  const levelOf = (xp) => Math.floor(Math.sqrt(xp / 12)) + 1;
  const plotPrice = (n) => 150 * 2 ** (n - 3);
  const load = (g, u, cfg) => {
    db.run('INSERT OR IGNORE INTO farm (guild_id, user_id, plots) VALUES (?, ?, ?)', g, u, cfg.startPlots);
    return { ...db.get('SELECT * FROM farm WHERE guild_id = ? AND user_id = ?', g, u), crops: db.all('SELECT slot, crop, ready_at FROM farm_crops WHERE guild_id = ? AND user_id = ? ORDER BY slot', g, u) };
  };
  const grow = (c, cfg) => Math.max(30, Math.round(c.minutes * 60 * cfg.growPercent / 100));
  const sale = (c, cfg) => Math.max(1, Math.round(c.sale * cfg.pricePercent / 100));

  function view(p, cfg, note = '') {
    const level = levelOf(p.xp);
    const cells = Array.from({ length: p.plots }, (_, n) => p.crops.find((c) => c.slot === n));
    const field = cells.map((c) => (!c ? '🟫' : c.ready_at <= now() ? crop(c.crop).emoji : '🌱')).join(' ').replace(/((?:\S+ ){5}\S+) /g, '$1\n');
    const next = p.crops.filter((c) => c.ready_at > now()).sort((a, b) => a.ready_at - b.ready_at)[0];
    const id = (x) => `farm:${p.user_id}:${x}`;
    const free = p.plots - p.crops.length;
    const open = CROPS.filter((c) => c.level <= level);
    return v2.msg(v2.card({ color: 0x23a559, parts: [
      v2.text(`## 🚜 ${T('Your farm', 'Ta ferme')}\n🪙 **${p.coins}** · ⭐ ${T('Level', 'Niveau')} **${level}** (${p.xp} XP)${note ? `\n> ${note}` : ''}`), v2.sep(),
      v2.text(`${field}\n${next ? `-# ${T('Next harvest', 'Prochaine récolte')} <t:${next.ready_at}:R>` : `-# ${free ? T('Plant something.', 'Plante quelque chose.') : T('Everything is ripe.', 'Tout est mûr.')}`}`),
      free ? new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(id('plant')).setPlaceholder(fill(T('Plant the {free} free plots', 'Planter les {free} parcelles libres'), { free })).addOptions(open.map((c) => ({ label: `${tr(c.name)} · ${c.seed} 🪙`, value: c.id, emoji: c.emoji, description: `${T('sells', 'se vend')} ${sale(c, cfg)} · ${Math.round(grow(c, cfg) / 60)} min` })))) : null,
      v2.row(v2.button(id('harvest'), T('Harvest and sell', 'Récolter et vendre'), 'success', '🧺'), p.plots < cfg.maxPlots ? v2.button(id('plot'), `${T('New plot', 'Nouvelle parcelle')} · ${plotPrice(p.plots)} 🪙`, 'secondary', '🟫').setDisabled(p.coins < plotPrice(p.plots)) : null, v2.button(id('top'), T('Ranking', 'Classement'), 'secondary', '🏆')),
    ] }), { ephemeral: true });
  }

  return {
    memberLanguage: true,
    schema: z.object({
      channels: z.array(snowflake).max(25).default([]),
      startPlots: z.number().int().min(3).max(12).default(4),
      maxPlots: z.number().int().min(3).max(24).default(12),
      growPercent: z.number().int().min(10).max(400).default(100),
      pricePercent: z.number().int().min(50).max(300).default(100),
    }),
    fields: [
      { key: 'channels', type: 'channels', label: { en: 'Channels where /farm works (empty = everywhere)', fr: 'Salons où /farm fonctionne (vide = partout)' } },
      { key: 'startPlots', type: 'number', label: { en: 'Plots at the start (3 to 12)', fr: 'Parcelles au départ (3 à 12)' } },
      { key: 'maxPlots', type: 'number', label: { en: 'Maximum plots (3 to 24)', fr: 'Parcelles au maximum (3 à 24)' } },
      { key: 'growPercent', type: 'number', label: { en: 'Growing time (%, 50 = twice as fast)', fr: 'Temps de pousse (%, 50 = deux fois plus vite)' } },
      { key: 'pricePercent', type: 'number', label: { en: 'Sale prices (%)', fr: 'Prix de vente (%)' } },
    ],
    userData: [{ table: 'farm', column: 'user_id', label: { en: 'Your Farm game', fr: 'Ta partie de Ferme' } }, { table: 'farm_crops', column: 'user_id', label: { en: 'Your crops in the Farm game', fr: 'Tes cultures dans le jeu de Ferme' } }],
    tables: ['farm', 'farm_crops'],
    migrations: [`CREATE TABLE farm (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, coins INTEGER NOT NULL DEFAULT 50, xp INTEGER NOT NULL DEFAULT 0, plots INTEGER NOT NULL, PRIMARY KEY (guild_id, user_id));
      CREATE TABLE farm_crops (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, slot INTEGER NOT NULL, crop TEXT NOT NULL, ready_at INTEGER NOT NULL, PRIMARY KEY (guild_id, user_id, slot));`],
    commands: [{
      data: new SlashCommandBuilder().setName('farm').setDescription('Your farm: plant, harvest, sell').setDescriptionLocalizations({ fr: 'Ta ferme : planter, récolter, vendre' }).setContexts(0),
      async execute(i, { cfg }) {
        if (cfg.channels.length && !cfg.channels.includes(i.channelId)) return i.reply({ content: `${T('Play in', 'Joue dans')} ${cfg.channels.map((c) => `<#${c}>`).join(' ')}`, flags: 64 });
        await i.reply(view(load(i.guildId, i.user.id, cfg), cfg));
      },
    }],
    async interactions(i, { cfg, args: [owner, what] }) {
      if (owner !== i.user.id) return i.reply({ content: T('Open your own with /farm.', 'Ouvre la tienne avec /farm.'), flags: 64 });
      const [g, u] = [i.guildId, i.user.id];
      const p = load(g, u, cfg);
      const again = (note) => i.update(view(load(g, u, cfg), cfg, note));
      if (what === 'plant') {
        const c = crop(i.values?.[0]);
        if (!c || c.level > levelOf(p.xp)) return again();
        const used = new Set(p.crops.map((x) => x.slot));
        const slots = Array.from({ length: p.plots }, (_, n) => n).filter((n) => !used.has(n)).slice(0, Math.floor(p.coins / c.seed));
        if (!slots.length) return again(T('Not enough coins.', 'Pas assez de pièces.'));
        db.tx(() => {
          for (const s of slots) db.run('INSERT INTO farm_crops (guild_id, user_id, slot, crop, ready_at) VALUES (?, ?, ?, ?, ?)', g, u, s, c.id, now() + grow(c, cfg));
          db.run('UPDATE farm SET coins = coins - ? WHERE guild_id = ? AND user_id = ?', slots.length * c.seed, g, u);
        });
        return again(`${c.emoji} × ${slots.length}`);
      }
      if (what === 'harvest') {
        const ripe = p.crops.filter((x) => x.ready_at <= now());
        const coins = ripe.reduce((a, x) => a + sale(crop(x.crop), cfg), 0);
        const xp = ripe.reduce((a, x) => a + crop(x.crop).xp, 0);
        db.tx(() => {
          for (const x of ripe) db.run('DELETE FROM farm_crops WHERE guild_id = ? AND user_id = ? AND slot = ?', g, u, x.slot);
          // Broke, with nothing growing: a hand up, so nobody is stuck.
          const help = !ripe.length && !p.crops.length && p.coins < CROPS[0].seed ? 25 : 0;
          db.run('UPDATE farm SET coins = coins + ?, xp = xp + ? WHERE guild_id = ? AND user_id = ?', coins + help, xp, g, u);
        });
        return again(ripe.length ? `+${coins} 🪙 · +${xp} XP` : T('Nothing is ripe yet.', "Rien n'est mûr."));
      }
      if (what === 'plot') {
        if (p.plots >= cfg.maxPlots || p.coins < plotPrice(p.plots)) return again(T('Not enough coins.', 'Pas assez de pièces.'));
        db.run('UPDATE farm SET coins = coins - ?, plots = plots + 1 WHERE guild_id = ? AND user_id = ?', plotPrice(p.plots), g, u);
        return again(T('New plot!', 'Nouvelle parcelle !'));
      }
      if (what === 'top') {
        const rows = db.all('SELECT user_id, xp, coins FROM farm WHERE guild_id = ? ORDER BY xp DESC LIMIT 10', g);
        return i.reply(v2.msg(v2.card({ color: 0x23a559, parts: [v2.text(`## 🏆 ${T('Best farmers', 'Meilleurs fermiers')}\n${rows.map((r, n) => `**${n + 1}.** <@${r.user_id}> · ${T('Level', 'Niveau')} ${levelOf(r.xp)} · ${r.coins} 🪙`).join('\n')}`)] }), { ephemeral: true }));
      }
    },
  };
};
