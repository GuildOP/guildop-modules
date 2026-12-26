export default ({ z, client, db, tr, v2, discord, shared = (f) => f }) => {
  if (!v2) throw new Error('needs a newer GuildOP (Components V2 support). Update GuildOP first.');
  const { SlashCommandBuilder, PermissionFlagsBits: P } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const UNITS = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
  const now = () => Math.floor(Date.now() / 1000);
  const parse = (text) => {
    const clean = String(text).toLowerCase().replace(/\s+/g, '');
    const parts = [...clean.matchAll(/(\d+)([smhdw])/g)];
    if (!parts.length || parts.map((p) => p[0]).join('') !== clean) return null;
    const total = parts.reduce((sum, [, n, u]) => sum + Number(n) * UNITS[u], 0);
    return total >= 30 && total <= 90 * 86400 ? total : null;
  };
  const count = (id) => db.get('SELECT COUNT(*) AS n FROM giveaway_entries WHERE giveaway_id = ?', id).n;
  const names = (ids) => (ids.length ? ids.map((u) => `<@${u}>`).join(', ') : T('nobody', 'personne'));
  const emo = (s) => (s && (/^<a?:\w+:\d+>$/.test(s) || /[^\x00-\x7f]/.test(s)) ? s : undefined);

  // Everyone reads the card and the results, so they stay in the language of the site.
  const render = shared((g, cfg, winners = null) => {
    const ended = !!g.ended;
    const extra = JSON.parse(g.rules || '{}');
    const rules = [
      extra.roles?.length ? `🔒 ${T('Required role', 'Rôle requis')}: ${extra.roles.map((r) => `<@&${r}>`).join(' ')}` : null,
      extra.hostId ? `${T('Hosted by', 'Organisé par')} <@${extra.hostId}>` : null,
    ].filter(Boolean).join('\n');
    const body = ended
      ? `**${T('Winner(s)', 'Gagnant(s)')}:** ${names(winners ?? JSON.parse(g.winner_ids))}`
      : `**${T('Ends', 'Fin')}** <t:${g.ends_at}:R> (<t:${g.ends_at}:f>)\n**${T('Winners', 'Gagnants')}:** ${g.winners}`;
    const parts = [
      v2.text(`## ${cfg.emoji} ${g.prize}`), v2.text(body), rules ? v2.text(rules) : null, v2.sep(),
      v2.text(`**${count(g.id)}** ${T('entries', 'participations')}${ended ? ` · ${T('ended', 'terminé')}` : ''}`),
      v2.row(
        v2.button(`giveaways:enter:${g.id}`, ended ? T('Ended', 'Terminé') : cfg.buttonLabel, ended ? 'secondary' : 'success', emo(cfg.emoji)).setDisabled(ended),
        v2.button(`giveaways:manage:${g.id}`, T('Manage', 'Gérer'), 'secondary', '⚙️'),
      ),
    ];
    return v2.msg(v2.card({ color: ended ? 0x80848e : v2.hex(cfg.color, 0xf0b232), parts }));
  });

  const finish = shared(async (g, cfg, announce = true) => {
    const guild = client.guilds.cache.get(g.guild_id);
    const extra = JSON.parse(g.rules || '{}');
    const pool = db.all('SELECT user_id FROM giveaway_entries WHERE giveaway_id = ?', g.id).map((r) => r.user_id)
      .filter((u) => guild?.members.cache.has(u) && (!extra.roles?.length || extra.roles.some((r) => guild.members.cache.get(u).roles.cache.has(r))));
    // Members with a bonus role get extra tickets in the draw.
    const tickets = pool.flatMap((u) => Array(1 + (cfg.bonusRoles.some((r) => guild.members.cache.get(u)?.roles.cache.has(r)) ? cfg.bonusEntries : 0)).fill(u));
    const picked = [];
    while (picked.length < g.winners && tickets.length) {
      const w = tickets[Math.floor(Math.random() * tickets.length)];
      picked.push(w);
      for (let n = tickets.length - 1; n >= 0; n--) if (tickets[n] === w) tickets.splice(n, 1);
    }
    db.run('UPDATE giveaways SET ended = 1, winner_ids = ? WHERE id = ?', JSON.stringify(picked), g.id);
    const channel = guild?.channels.cache.get(g.channel_id);
    const msg = await channel?.messages.fetch(g.message_id).catch(() => null);
    await msg?.edit(render({ ...g, ended: 1 }, cfg, picked));
    if (announce && channel) {
      const text = picked.length ? `🎉 ${T('Congratulations', 'Félicitations')} ${names(picked)}! **${g.prize}**` : `😕 ${T('Nobody entered', "Personne n'a participé")}: **${g.prize}**`;
      await channel.send({ ...v2.msg(v2.card({ color: 0xf0b232, parts: [v2.text(text), msg ? v2.row(v2.button(msg.url, T('Giveaway', 'Concours'))) : null] }), { users: picked }) });
    }
    if (cfg.dmWinners) for (const id of picked) (await client.users.fetch(id).catch(() => null))?.send(`🎉 ${T('You won', 'Tu as gagné')} **${g.prize}** — ${guild?.name ?? ''}`).catch(() => {});
    return picked;
  });

  async function start(cfg, guild, channel, body) {
    const prize = String(body.prize ?? '').trim().slice(0, 200);
    if (!prize) throw Object.assign(new Error(T('Write the prize.', 'Écris le prix.')), { code: 400 });
    const seconds = parse(body.duration || cfg.defaultDuration);
    if (!seconds) throw Object.assign(new Error(T('Use a duration like 30m, 2h or 3d (30 seconds to 90 days).', 'Utilise une durée comme 30m, 2h ou 3d (30 secondes à 90 jours).')), { code: 400 });
    const winners = Math.min(20, Math.max(1, Number(body.winners) || cfg.defaultWinners));
    const roles = Array.isArray(body.roles) ? body.roles.filter((r) => /^\d{17,20}$/.test(r)).slice(0, 5) : [];
    const id = Number(db.run('INSERT INTO giveaways (guild_id, channel_id, prize, winners, ends_at, rules) VALUES (?, ?, ?, ?, ?, ?)', guild.id, channel.id, prize, winners, now() + seconds, JSON.stringify({ roles })).lastInsertRowid);
    const msg = await channel.send(render(db.get('SELECT * FROM giveaways WHERE id = ?', id), cfg));
    db.run('UPDATE giveaways SET message_id = ? WHERE id = ?', msg.id, id);
    if (cfg.pingRole) await channel.send({ content: `<@&${cfg.pingRole}>`, allowedMentions: { roles: [cfg.pingRole] } }).then((m) => setTimeout(() => m.delete().catch(() => {}), 2000)).catch(() => {});
    return { id, msg };
  }

  async function manage(i, cfg, g) {
    if (!i.member.permissions.has(P.ManageGuild)) return i.reply({ content: T('Only staff can manage giveaways.', 'Seul le personnel peut gérer les concours.'), flags: 64 });
    const parts = [
      v2.text(`### ⚙️ ${g.prize}\n${count(g.id)} ${T('entries', 'participations')} · ${g.ended ? T('ended', 'terminé') : T('running', 'en cours')}`),
      v2.row(g.ended
        ? [v2.button(`giveaways:reroll:${g.id}`, T('Reroll winners', 'Nouveau tirage'), 'primary', '🔁')]
        : [v2.button(`giveaways:end:${g.id}`, T('End now', 'Terminer maintenant'), 'danger', '⏹️'), v2.button(`giveaways:cancel:${g.id}`, T('Cancel (no winner)', 'Annuler (sans gagnant)'), 'secondary', '🗑️')]),
    ];
    return i.reply(v2.msg(v2.card({ parts }), { ephemeral: true }));
  }

  return {
    schema: z.object({
      color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#f0b232'),
      emoji: z.string().max(40).default('🎉'),
      buttonLabel: z.string().max(80).default(() => tr({ en: 'Enter' })),
      defaultWinners: z.number().int().min(1).max(20).default(1),
      defaultDuration: z.string().max(20).default('1d'),
      pingRole: snowflake.nullable().default(null),
      dmWinners: z.boolean().default(true),
      bonusRoles: z.array(snowflake).max(10).default([]),
      bonusEntries: z.number().int().min(1).max(10).default(1),
    }),
    fields: [
      { type: 'group', label: { en: 'Look', fr: 'Apparence' } },
      { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
      { key: 'emoji', type: 'text', label: { en: 'Emoji', fr: 'Émoji' } },
      { key: 'buttonLabel', type: 'text', label: { en: 'Button text', fr: 'Texte du bouton' } },
      { type: 'group', label: { en: 'Defaults', fr: 'Valeurs par défaut' } },
      { key: 'defaultWinners', type: 'number', label: { en: 'Number of winners', fr: 'Nombre de gagnants' } },
      { key: 'defaultDuration', type: 'text', suggest: ['1h', '1d', '3d', '1w'], label: { en: 'Duration (30m, 2h, 3d, 1w)', fr: 'Durée (30m, 2h, 3d, 1w)' } },
      { key: 'pingRole', type: 'role', label: { en: 'Role to ping when a giveaway starts', fr: 'Rôle à mentionner au lancement' } },
      { key: 'dmWinners', type: 'bool', label: { en: 'Message the winners privately', fr: 'Écrire aux gagnants en privé' } },
      { type: 'group', label: { en: 'Bonus entries', fr: 'Participations bonus' } },
      { key: 'bonusRoles', type: 'roles', label: { en: 'Roles with more chances (boosters, supporters...)', fr: 'Rôles avec plus de chances (boosters, soutiens...)' } },
      { key: 'bonusEntries', type: 'number', label: { en: 'Extra entries for those roles', fr: 'Participations en plus pour ces rôles' } },
    ],
    previews: ({ cfg }) => [{ label: { en: 'A giveaway', fr: 'Un concours' }, payload: () => render({ id: 0, prize: T('A surprise', 'Une surprise'), winners: cfg.defaultWinners, ends_at: now() + (parse(cfg.defaultDuration) ?? 86400), ended: 0, rules: '{}', winner_ids: '[]' }, cfg) }],
    actions: [{
      key: 'start',
      channel: true,
      label: { en: 'Start a giveaway', fr: 'Lancer un concours' },
      help: { en: 'Posts the giveaway in the channel. Members enter with the button; staff manage it with the ⚙️ button (end, reroll, cancel).', fr: 'Publie le concours dans le salon. Les membres participent avec le bouton ; le personnel le gère avec le bouton ⚙️ (terminer, nouveau tirage, annuler).' },
      fields: [
        { key: 'prize', type: 'text', label: { en: 'Prize', fr: 'Prix' } },
        { key: 'duration', type: 'text', suggest: ['1h', '1d', '3d', '1w'], label: { en: 'Duration (empty = default)', fr: 'Durée (vide = défaut)' } },
        { key: 'winners', type: 'number', min: 0, max: 20, label: { en: 'Winners (0 = default)', fr: 'Gagnants (0 = défaut)' } },
        { key: 'roles', type: 'roles', label: { en: 'Only members with one of these roles can win (optional)', fr: 'Seuls les membres avec un de ces rôles peuvent gagner (optionnel)' } },
      ],
      async run({ cfg, guild, channel, body }) {
        const { id } = await start(cfg, guild, channel, body);
        return { message: `#${id} → #${channel.name}` };
      },
    }],
    memberLanguage: true,
    commands: [{
      data: new SlashCommandBuilder().setName('giveaway').setNameLocalizations({ fr: 'concours' }).setDescription('Start a giveaway in this channel').setDescriptionLocalizations({ fr: 'Lancer un concours dans ce salon' }).setDefaultMemberPermissions(P.ManageGuild).setContexts(0)
        .addStringOption((o) => o.setName('prize').setNameLocalizations({ fr: 'prix' }).setDescription('What people can win').setDescriptionLocalizations({ fr: 'Ce que les gens peuvent gagner' }).setRequired(true).setMaxLength(200))
        .addStringOption((o) => o.setName('duration').setNameLocalizations({ fr: 'durée' }).setDescription('30m, 2h, 3d (empty = the one in the settings)').setDescriptionLocalizations({ fr: '30m, 2h, 3d (vide = celle des réglages)' }).setMaxLength(20))
        .addIntegerOption((o) => o.setName('winners').setNameLocalizations({ fr: 'gagnants' }).setDescription('How many winners').setDescriptionLocalizations({ fr: 'Combien de gagnants' }).setMinValue(1).setMaxValue(20))
        .addRoleOption((o) => o.setName('role').setNameLocalizations({ fr: 'rôle' }).setDescription('Only for this role').setDescriptionLocalizations({ fr: 'Seulement pour ce rôle' })),
      async execute(i, { cfg }) {
        if (!i.channel?.permissionsFor(i.guild.members.me)?.has(['ViewChannel', 'SendMessages'])) return i.reply({ content: T('I cannot write in this channel.', 'Je ne peux pas écrire dans ce salon.'), flags: 64 });
        await i.deferReply({ flags: 64 });
        const role = i.options.getRole('role');
        try {
          const { msg } = await start(cfg, i.guild, i.channel, { prize: i.options.getString('prize'), duration: i.options.getString('duration'), winners: i.options.getInteger('winners'), roles: role ? [role.id] : [] });
          await i.editReply(`✅ ${msg.url}`);
        } catch (e) { if (e.code !== 400) throw e; await i.editReply(e.message); }
      },
    }],
    userData: [{ table: 'giveaway_entries', column: 'user_id', label: { en: 'Giveaways you joined', fr: 'Concours auxquels tu participes' } }],
    tables: ['giveaways', 'giveaway_entries'],
    migrations: [
      `CREATE TABLE giveaways (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT, prize TEXT NOT NULL, winners INTEGER NOT NULL, ends_at INTEGER NOT NULL, ended INTEGER NOT NULL DEFAULT 0, winner_ids TEXT NOT NULL DEFAULT '[]');
       CREATE TABLE giveaway_entries (giveaway_id INTEGER NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (giveaway_id, user_id));`,
      "ALTER TABLE giveaways ADD COLUMN rules TEXT NOT NULL DEFAULT '{}';",
    ],
    async interactions(i, { cfg, args }) {
      const g = db.get('SELECT * FROM giveaways WHERE id = ? AND guild_id = ?', Number(args[1]), i.guildId);
      if (!g) return i.reply({ content: T('Unknown giveaway.', 'Concours inconnu.'), flags: 64 });
      if (args[0] === 'manage') return manage(i, cfg, g);
      if (args[0] === 'enter') {
        if (g.ended) return i.reply({ content: T('This giveaway is over.', 'Ce concours est terminé.'), flags: 64 });
        const rules = JSON.parse(g.rules || '{}');
        if (rules.roles?.length && !rules.roles.some((r) => i.member.roles.cache.has(r))) return i.reply({ content: T('You need a specific role to enter.', 'Il faut un rôle précis pour participer.'), flags: 64 });
        if (!db.run('INSERT OR IGNORE INTO giveaway_entries (giveaway_id, user_id) VALUES (?, ?)', g.id, i.user.id).changes) {
          return i.reply(v2.msg(v2.card({ parts: [v2.text(T('You are already in. Good luck!', 'Tu participes déjà. Bonne chance !')), v2.row(v2.button(`giveaways:leave:${g.id}`, T('Leave the giveaway', 'Quitter le concours'), 'secondary'))] }), { ephemeral: true }));
        }
        await i.update(render(g, cfg));
        return i.followUp({ content: `✅ ${T('You are in. Good luck!', 'Tu participes. Bonne chance !')}`, flags: 64 });
      }
      if (args[0] === 'leave') {
        if (g.ended) return i.reply({ content: T('This giveaway is over.', 'Ce concours est terminé.'), flags: 64 });
        db.run('DELETE FROM giveaway_entries WHERE giveaway_id = ? AND user_id = ?', g.id, i.user.id);
        await i.update(v2.msg(v2.card({ parts: [v2.text(T('You left the giveaway.', 'Tu as quitté le concours.'))] }), { ephemeral: true }));
        return void await i.guild.channels.cache.get(g.channel_id)?.messages.edit(g.message_id, render(g, cfg)).catch(() => {});
      }
      if (!i.member.permissions.has(P.ManageGuild)) return i.reply({ content: T('Only staff can do that.', 'Réservé au personnel.'), flags: 64 });
      if (args[0] === 'end' && !g.ended) { await i.update(v2.msg(v2.card({ parts: [v2.text('…')] }), { ephemeral: true })); await finish(g, cfg); return; }
      if (args[0] === 'reroll' && g.ended) { await i.update(v2.msg(v2.card({ parts: [v2.text('…')] }), { ephemeral: true })); await finish({ ...g, ended: 0 }, cfg); return; }
      if (args[0] === 'cancel' && !g.ended) {
        db.run('UPDATE giveaways SET ended = 1 WHERE id = ?', g.id);
        await client.guilds.cache.get(g.guild_id)?.channels.cache.get(g.channel_id)?.messages.delete(g.message_id).catch(() => {});
        return i.update(v2.msg(v2.card({ parts: [v2.text(T('Giveaway cancelled.', 'Concours annulé.'))] }), { ephemeral: true }));
      }
      return i.reply({ content: T('The giveaway already changed. Open the menu again.', 'Le concours a déjà changé. Ouvre le menu de nouveau.'), flags: 64 });
    },
    jobs: [{
      every: 15_000,
      async run({ cfg, guildId }) {
        for (const g of db.all('SELECT * FROM giveaways WHERE guild_id = ? AND ended = 0 AND ends_at <= ?', guildId, now())) await finish(g, cfg);
      },
    }],
  };
};
