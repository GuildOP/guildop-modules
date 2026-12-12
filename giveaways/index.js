export default ({ z, discord, client, db, tr }) => {
  const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = discord;
  const UNITS = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
  const now = () => Math.floor(Date.now() / 1000);
  const parse = (text) => {
    const clean = text.toLowerCase().replace(/\s+/g, '');
    const parts = [...clean.matchAll(/(\d+)([smhdw])/g)];
    if (!parts.length || parts.map((p) => p[0]).join('') !== clean) return null;
    const total = parts.reduce((sum, [, n, u]) => sum + Number(n) * UNITS[u], 0);
    return total >= 30 && total <= 90 * 86400 ? total : null;
  };
  const entries = (id) => db.get('SELECT COUNT(*) AS n FROM giveaway_entries WHERE giveaway_id = ?', id).n;
  const winnersLine = (ids) => (ids.length ? ids.map((u) => `<@${u}>`).join(', ') : tr({ en: 'nobody', fr: 'personne' }));

  const render = (g, winners = null) => {
    const ended = !!g.ended;
    const embed = new EmbedBuilder().setColor(ended ? 0x80848e : 0xf0b232).setTitle(`🎉 ${g.prize}`)
      .setDescription(ended ? `${tr({ en: 'Winner(s)', fr: 'Gagnant(s)' })}: ${winnersLine(winners ?? JSON.parse(g.winner_ids))}`
        : `${tr({ en: 'Ends', fr: 'Fin' })} <t:${g.ends_at}:R> · ${g.winners} ${tr({ en: 'winner(s)', fr: 'gagnant(s)' })}\n${tr({ en: 'Press the button to enter.', fr: 'Appuie sur le bouton pour participer.' })}`)
      .setFooter({ text: `${entries(g.id)} ${tr({ en: 'entries', fr: 'participations' })}` });
    const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`giveaways:enter:${g.id}`).setLabel(tr({ en: 'Enter', fr: 'Participer' })).setEmoji('🎉').setStyle(ButtonStyle.Success).setDisabled(ended));
    return { embeds: [embed], components: [row] };
  };

  async function finish(g, announce = true) {
    const guild = client.guilds.cache.get(g.guild_id);
    const pool = db.all('SELECT user_id FROM giveaway_entries WHERE giveaway_id = ?', g.id).map((r) => r.user_id).filter((u) => guild?.members.cache.has(u));
    const picked = [];
    while (picked.length < g.winners && pool.length) picked.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
    db.run('UPDATE giveaways SET ended = 1, winner_ids = ? WHERE id = ?', JSON.stringify(picked), g.id);
    const channel = guild?.channels.cache.get(g.channel_id);
    const msg = await channel?.messages.fetch(g.message_id).catch(() => null);
    await msg?.edit(render({ ...g, ended: 1 }, picked));
    if (announce && channel) await channel.send({ content: `🎉 ${tr({ en: 'Congratulations', fr: 'Félicitations' })} ${winnersLine(picked)}! **${g.prize}**`, allowedMentions: { users: picked } });
    return picked;
  }

  return {
    schema: z.object({}),
    fields: [],
    migrations: [`
      CREATE TABLE giveaways (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT, prize TEXT NOT NULL, winners INTEGER NOT NULL, ends_at INTEGER NOT NULL, ended INTEGER NOT NULL DEFAULT 0, winner_ids TEXT NOT NULL DEFAULT '[]');
      CREATE TABLE giveaway_entries (giveaway_id INTEGER NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (giveaway_id, user_id));
    `],
    commands: [{
      data: new SlashCommandBuilder().setName('giveaway').setDescription('Giveaways').setDescriptionLocalizations({ fr: 'Concours' })
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild).setContexts(0)
        .addSubcommand((s) => s.setName('start').setDescription('Start a giveaway')
          .addStringOption((o) => o.setName('prize').setDescription('Prize').setMaxLength(200).setRequired(true))
          .addStringOption((o) => o.setName('duration').setDescription('Like 30m, 2h or 3d').setRequired(true))
          .addIntegerOption((o) => o.setName('winners').setDescription('Number of winners').setMinValue(1).setMaxValue(10)))
        .addSubcommand((s) => s.setName('end').setDescription('End a giveaway now').addIntegerOption((o) => o.setName('id').setDescription('Giveaway number').setRequired(true)))
        .addSubcommand((s) => s.setName('reroll').setDescription('Pick new winners').addIntegerOption((o) => o.setName('id').setDescription('Giveaway number').setRequired(true))),
      async execute(i) {
        const sub = i.options.getSubcommand();
        if (sub === 'start') {
          const seconds = parse(i.options.getString('duration'));
          if (!seconds) return i.reply({ content: tr({ en: 'Use a duration like 30m, 2h or 3d (30 seconds to 90 days).', fr: 'Utilise une durée comme 30m, 2h ou 3d (30 secondes à 90 jours).' }), flags: 64 });
          const id = Number(db.run('INSERT INTO giveaways (guild_id, channel_id, prize, winners, ends_at) VALUES (?, ?, ?, ?, ?)', i.guildId, i.channelId, i.options.getString('prize'), i.options.getInteger('winners') ?? 1, now() + seconds).lastInsertRowid);
          const msg = await i.channel.send(render(db.get('SELECT * FROM giveaways WHERE id = ?', id)));
          db.run('UPDATE giveaways SET message_id = ? WHERE id = ?', msg.id, id);
          return i.reply({ content: `✅ #${id}`, flags: 64 });
        }
        const g = db.get('SELECT * FROM giveaways WHERE id = ? AND guild_id = ?', i.options.getInteger('id'), i.guildId);
        if (!g) return i.reply({ content: tr({ en: 'Unknown giveaway.', fr: 'Concours inconnu.' }), flags: 64 });
        if (sub === 'end' && g.ended) return i.reply({ content: tr({ en: 'Already ended. Use reroll.', fr: 'Déjà terminé. Utilise reroll.' }), flags: 64 });
        if (sub === 'reroll' && !g.ended) return i.reply({ content: tr({ en: 'Not ended yet.', fr: 'Pas encore terminé.' }), flags: 64 });
        await i.deferReply({ flags: 64 });
        await finish(g);
        await i.editReply('✅');
      },
    }],
    async interactions(i, { args }) {
      if (args[0] !== 'enter') return;
      const g = db.get('SELECT * FROM giveaways WHERE id = ? AND guild_id = ?', Number(args[1]), i.guildId);
      if (!g || g.ended) return i.reply({ content: tr({ en: 'This giveaway is over.', fr: 'Ce concours est terminé.' }), flags: 64 });
      db.run('INSERT OR IGNORE INTO giveaway_entries (giveaway_id, user_id) VALUES (?, ?)', g.id, i.user.id);
      await i.update(render(g));
    },
    jobs: [{
      every: 15_000,
      async run({ guildId }) {
        for (const g of db.all('SELECT * FROM giveaways WHERE guild_id = ? AND ended = 0 AND ends_at <= ?', guildId, now())) await finish(g);
      },
    }],
  };
};
