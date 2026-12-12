export default ({ z, discord, client, db, tr }) => {
  const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits: P } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const button = (id, label, style) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
  const isStaff = (member, cfg) => member.permissions.has(P.ManageChannels) || cfg.staffRoles.some((r) => member.roles.cache.has(r));

  async function open(i, cfg) {
    const mine = db.all('SELECT channel_id FROM tickets WHERE guild_id = ? AND user_id = ? AND closed = 0', i.guildId, i.user.id).find((t) => i.guild.channels.cache.has(t.channel_id));
    if (mine) return i.reply({ content: tr({ en: `You already have a ticket: <#${mine.channel_id}>`, fr: `Tu as déjà un ticket : <#${mine.channel_id}>` }), flags: 64 });
    const allow = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles];
    const overwrites = [
      { id: i.guildId, deny: [P.ViewChannel] },
      { id: i.user.id, allow },
      { id: client.user.id, allow: [...allow, P.ManageChannels] },
      ...cfg.staffRoles.map((id) => ({ id, allow })),
    ];
    const name = `ticket-${i.user.username.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20) || 'user'}`;
    const channel = await i.guild.channels.create({ name, type: ChannelType.GuildText, parent: cfg.category ?? undefined, permissionOverwrites: overwrites });
    db.run('INSERT INTO tickets (guild_id, channel_id, user_id, created_at) VALUES (?, ?, ?, ?)', i.guildId, channel.id, i.user.id, Math.floor(Date.now() / 1000));
    const embed = new EmbedBuilder().setColor(0x5865f2).setDescription(tr({ en: 'Describe what you need. A staff member will answer here.', fr: 'Décris ce dont tu as besoin. Un membre du personnel répondra ici.' }));
    await channel.send({ content: `<@${i.user.id}> ${cfg.staffRoles.map((r) => `<@&${r}>`).join(' ')}`.trim(), embeds: [embed], components: [new ActionRowBuilder().addComponents(button('tickets:close', tr({ en: 'Close ticket', fr: 'Fermer le ticket' }), ButtonStyle.Danger))], allowedMentions: { users: [i.user.id], roles: cfg.staffRoles } });
    await i.reply({ content: `✅ ${channel}`, flags: 64 });
  }

  async function close(i, cfg) {
    const t = db.get('SELECT * FROM tickets WHERE channel_id = ? AND closed = 0', i.channelId);
    if (!t) return i.reply({ content: tr({ en: 'This is not an open ticket.', fr: "Ceci n'est pas un ticket ouvert." }), flags: 64 });
    if (t.user_id !== i.user.id && !isStaff(i.member, cfg)) return i.reply({ content: tr({ en: 'Only the ticket owner or staff can close it.', fr: 'Seul le créateur du ticket ou le personnel peut le fermer.' }), flags: 64 });
    db.run('UPDATE tickets SET closed = 1 WHERE id = ?', t.id);
    await i.reply(tr({ en: 'Closing this ticket in 5 seconds. Nothing is saved.', fr: 'Fermeture du ticket dans 5 secondes. Rien n\'est conservé.' }));
    setTimeout(() => i.channel.delete().catch(() => {}), 5000);
  }

  return {
    schema: z.object({
      category: snowflake.nullable().default(null),
      staffRoles: z.array(snowflake).max(10).default([]),
      panelTitle: z.string().max(100).default('Support'),
      panelText: z.string().max(500).default('Press the button to open a private ticket with the staff.'),
    }),
    fields: [
      { key: 'category', type: 'category', label: { en: 'Category for new tickets', fr: 'Catégorie des nouveaux tickets' } },
      { key: 'staffRoles', type: 'roles', label: { en: 'Staff roles that can see tickets', fr: 'Rôles du personnel qui voient les tickets' } },
      { key: 'panelTitle', type: 'text', label: { en: 'Panel title', fr: 'Titre du panneau' } },
      { key: 'panelText', type: 'textarea', label: { en: 'Panel text', fr: 'Texte du panneau' } },
    ],
    migrations: ['CREATE TABLE tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, user_id TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);'],
    commands: [{
      data: new SlashCommandBuilder().setName('ticketpanel').setDescription('Post the "open a ticket" panel here').setDescriptionLocalizations({ fr: 'Poster le panneau « ouvrir un ticket » ici' })
        .setDefaultMemberPermissions(P.ManageGuild).setContexts(0),
      async execute(i, { cfg }) {
        const embed = new EmbedBuilder().setColor(0x5865f2).setTitle(cfg.panelTitle).setDescription(cfg.panelText);
        await i.channel.send({ embeds: [embed], components: [new ActionRowBuilder().addComponents(button('tickets:open', tr({ en: 'Open a ticket', fr: 'Ouvrir un ticket' }), ButtonStyle.Primary))] });
        await i.reply({ content: '✅', flags: 64 });
      },
    }],
    async interactions(i, { cfg, args }) {
      if (args[0] === 'open') return open(i, cfg);
      if (args[0] === 'close') return close(i, cfg);
    },
  };
};
