export default ({ z, discord, db, tr }) => {
  const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = discord;
  const COLORS = { open: 0x5865f2, approved: 0x23a559, denied: 0xf23f43 };

  const counts = (id) => ({
    up: db.get("SELECT COUNT(*) AS n FROM suggestion_votes WHERE suggestion_id = ? AND vote = 'up'", id).n,
    down: db.get("SELECT COUNT(*) AS n FROM suggestion_votes WHERE suggestion_id = ? AND vote = 'down'", id).n,
  });
  const render = (s, author) => {
    const c = counts(s.id);
    const e = new EmbedBuilder().setColor(COLORS[s.status]).setAuthor({ name: author.username, iconURL: author.displayAvatarURL() })
      .setTitle(`#${s.id} · ${{ open: tr({ en: 'Suggestion', fr: 'Suggestion' }), approved: tr({ en: 'Approved', fr: 'Approuvée' }), denied: tr({ en: 'Denied', fr: 'Refusée' }) }[s.status]}`)
      .setDescription(s.text).addFields({ name: '👍', value: String(c.up), inline: true }, { name: '👎', value: String(c.down), inline: true });
    if (s.reason) e.addFields({ name: tr({ en: 'Staff answer', fr: 'Réponse du personnel' }), value: s.reason });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`suggestions:vote:${s.id}:up`).setLabel('👍').setStyle(ButtonStyle.Secondary).setDisabled(s.status !== 'open'),
      new ButtonBuilder().setCustomId(`suggestions:vote:${s.id}:down`).setLabel('👎').setStyle(ButtonStyle.Secondary).setDisabled(s.status !== 'open'),
    );
    return { embeds: [e], components: [row] };
  };

  async function decide(i, status) {
    const id = i.options.getInteger('id');
    const s = db.get('SELECT * FROM suggestions WHERE id = ? AND guild_id = ?', id, i.guildId);
    if (!s) return i.reply({ content: tr({ en: 'Unknown suggestion.', fr: 'Suggestion inconnue.' }), flags: 64 });
    db.run('UPDATE suggestions SET status = ?, reason = ? WHERE id = ?', status, i.options.getString('reason') ?? '', id);
    const msg = await i.guild.channels.cache.get(s.channel_id)?.messages.fetch(s.message_id).catch(() => null);
    const author = await i.client.users.fetch(s.user_id).catch(() => i.user);
    await msg?.edit(render({ ...s, status, reason: i.options.getString('reason') ?? '' }, author));
    await i.reply({ content: `✅ #${id}`, flags: 64 });
  }

  const reasonOpt = (o) => o.setName('reason').setDescription('Reason').setMaxLength(300);
  return {
    schema: z.object({ channel: z.string().regex(/^\d{17,20}$/).nullable().default(null) }),
    fields: [{ key: 'channel', type: 'channel', label: { en: 'Suggestions channel', fr: 'Salon des suggestions' } }],
    migrations: [`
      CREATE TABLE suggestions (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, channel_id TEXT, message_id TEXT, text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
      CREATE TABLE suggestion_votes (suggestion_id INTEGER NOT NULL, user_id TEXT NOT NULL, vote TEXT NOT NULL, PRIMARY KEY (suggestion_id, user_id));
    `],
    commands: [
      {
        data: new SlashCommandBuilder().setName('suggest').setDescription('Post a suggestion').setDescriptionLocalizations({ fr: 'Poster une suggestion' })
          .addStringOption((o) => o.setName('text').setDescription('Your idea').setMaxLength(1500).setRequired(true)).setContexts(0),
        async execute(i, { cfg }) {
          const ch = cfg.channel && i.guild.channels.cache.get(cfg.channel);
          if (!ch?.isTextBased()) return i.reply({ content: tr({ en: 'The suggestions channel is not set up yet.', fr: "Le salon des suggestions n'est pas encore configuré." }), flags: 64 });
          const id = Number(db.run('INSERT INTO suggestions (guild_id, user_id, text, created_at) VALUES (?, ?, ?, ?)', i.guildId, i.user.id, i.options.getString('text'), Math.floor(Date.now() / 1000)).lastInsertRowid);
          const s = db.get('SELECT * FROM suggestions WHERE id = ?', id);
          const msg = await ch.send(render(s, i.user));
          db.run('UPDATE suggestions SET channel_id = ?, message_id = ? WHERE id = ?', ch.id, msg.id, id);
          await i.reply({ content: `✅ #${id} → ${ch}`, flags: 64 });
        },
      },
      {
        data: new SlashCommandBuilder().setName('suggestion').setDescription('Answer a suggestion').setDescriptionLocalizations({ fr: 'Répondre à une suggestion' })
          .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild).setContexts(0)
          .addSubcommand((s) => s.setName('approve').setDescription('Approve').addIntegerOption((o) => o.setName('id').setDescription('Number').setRequired(true)).addStringOption(reasonOpt))
          .addSubcommand((s) => s.setName('deny').setDescription('Deny').addIntegerOption((o) => o.setName('id').setDescription('Number').setRequired(true)).addStringOption(reasonOpt)),
        execute: (i) => decide(i, i.options.getSubcommand() === 'approve' ? 'approved' : 'denied'),
      },
    ],
    async interactions(i, { args }) {
      const [kind, id, vote] = args;
      if (kind !== 'vote') return;
      const s = db.get('SELECT * FROM suggestions WHERE id = ? AND guild_id = ?', Number(id), i.guildId);
      if (!s || s.status !== 'open') return i.reply({ content: '—', flags: 64 });
      db.run('INSERT INTO suggestion_votes (suggestion_id, user_id, vote) VALUES (?, ?, ?) ON CONFLICT(suggestion_id, user_id) DO UPDATE SET vote = excluded.vote', s.id, i.user.id, vote);
      const author = await i.client.users.fetch(s.user_id).catch(() => i.user);
      await i.update(render(s, author));
    },
  };
};
