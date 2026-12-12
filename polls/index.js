export default ({ z, discord, db, tr }) => {
  const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = discord;
  const now = () => Math.floor(Date.now() / 1000);

  const results = (poll) => {
    const options = JSON.parse(poll.options);
    const votes = db.all('SELECT choice, COUNT(*) AS n FROM poll_votes WHERE poll_id = ? GROUP BY choice', poll.id);
    const counts = options.map((_, i) => votes.find((v) => v.choice === i)?.n ?? 0);
    const total = counts.reduce((a, b) => a + b, 0);
    return { options, counts, total };
  };
  const render = (poll) => {
    const { options, counts, total } = results(poll);
    const lines = options.map((o, i) => {
      const pct = total ? Math.round((counts[i] / total) * 100) : 0;
      return `**${i + 1}. ${o}**\n${'█'.repeat(Math.round(pct / 5)) || '▏'} ${counts[i]} (${pct}%)`;
    });
    const embed = new EmbedBuilder().setColor(poll.closed ? 0x80848e : 0x5865f2).setTitle(poll.question).setDescription(lines.join('\n\n'))
      .setFooter({ text: `${total} ${tr({ en: 'votes', fr: 'votes' })}${poll.closed ? ' · ' + tr({ en: 'closed', fr: 'fermé' }) : ''}` });
    const row = new ActionRowBuilder().addComponents(options.map((o, i) =>
      new ButtonBuilder().setCustomId(`polls:vote:${poll.id}:${i}`).setLabel(String(i + 1)).setStyle(ButtonStyle.Primary).setDisabled(!!poll.closed)));
    return { embeds: [embed], components: [row] };
  };

  const option = (n) => (o) => o.setName(`option${n}`).setDescription(`Option ${n}`).setMaxLength(80).setRequired(n <= 2);
  return {
    schema: z.object({}),
    fields: [],
    migrations: [`
      CREATE TABLE polls (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, channel_id TEXT, message_id TEXT, user_id TEXT NOT NULL, question TEXT NOT NULL, options TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
      CREATE TABLE poll_votes (poll_id INTEGER NOT NULL, user_id TEXT NOT NULL, choice INTEGER NOT NULL, PRIMARY KEY (poll_id, user_id));
    `],
    commands: [{
      data: new SlashCommandBuilder().setName('poll').setDescription('Polls').setDescriptionLocalizations({ fr: 'Sondages' }).setContexts(0)
        .addSubcommand((s) => [1, 2, 3, 4, 5].reduce((b, n) => b.addStringOption(option(n)), s.setName('create').setDescription('Create a poll').addStringOption((o) => o.setName('question').setDescription('Question').setMaxLength(200).setRequired(true))))
        .addSubcommand((s) => s.setName('end').setDescription('Close a poll').addIntegerOption((o) => o.setName('id').setDescription('Poll number').setRequired(true))),
      async execute(i) {
        if (i.options.getSubcommand() === 'create') {
          const options = [1, 2, 3, 4, 5].map((n) => i.options.getString(`option${n}`)).filter(Boolean);
          const id = Number(db.run('INSERT INTO polls (guild_id, user_id, question, options, created_at) VALUES (?, ?, ?, ?, ?)', i.guildId, i.user.id, i.options.getString('question'), JSON.stringify(options), now()).lastInsertRowid);
          const msg = await i.reply({ ...render(db.get('SELECT * FROM polls WHERE id = ?', id)), fetchReply: true });
          db.run('UPDATE polls SET channel_id = ?, message_id = ? WHERE id = ?', i.channelId, msg.id, id);
          return;
        }
        const poll = db.get('SELECT * FROM polls WHERE id = ? AND guild_id = ?', i.options.getInteger('id'), i.guildId);
        if (!poll) return i.reply({ content: tr({ en: 'Unknown poll.', fr: 'Sondage inconnu.' }), flags: 64 });
        if (poll.user_id !== i.user.id && !i.memberPermissions.has(PermissionFlagsBits.ManageGuild)) return i.reply({ content: tr({ en: 'Only the author or staff can close it.', fr: "Seul l'auteur ou le personnel peut le fermer." }), flags: 64 });
        db.run('UPDATE polls SET closed = 1 WHERE id = ?', poll.id);
        const msg = await i.guild.channels.cache.get(poll.channel_id)?.messages.fetch(poll.message_id).catch(() => null);
        await msg?.edit(render({ ...poll, closed: 1 }));
        await i.reply({ content: '✅', flags: 64 });
      },
    }],
    async interactions(i, { args }) {
      const [kind, id, choice] = args;
      if (kind !== 'vote') return;
      const poll = db.get('SELECT * FROM polls WHERE id = ? AND guild_id = ?', Number(id), i.guildId);
      if (!poll || poll.closed) return i.reply({ content: tr({ en: 'This poll is closed.', fr: 'Ce sondage est fermé.' }), flags: 64 });
      db.run('INSERT INTO poll_votes (poll_id, user_id, choice) VALUES (?, ?, ?) ON CONFLICT(poll_id, user_id) DO UPDATE SET choice = excluded.choice', poll.id, i.user.id, Number(choice));
      await i.update(render(poll));
    },
  };
};
