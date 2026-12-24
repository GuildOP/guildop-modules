export default ({ z, discord, tr, v2, posts, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { ChannelType, PermissionFlagsBits: P } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const busy = new Set(); // one punishment per person, even if they post in a burst
  const warning = () => v2.msg(v2.card({ color: 0xf23f43, parts: [v2.text(`## 🍯 ${T('Do not write here', "N'écris pas ici")}\n${T('This channel is a trap for spam bots and stolen accounts. Anyone who writes here is removed from the server automatically.', "Ce salon est un piège pour les bots de pourriel et les comptes volés. Quiconque écrit ici est retiré du serveur automatiquement.")}`)] }));

  return {
    schema: z.object({
      trap: snowflake.nullable().default(null),
      action: z.enum(['softban', 'ban', 'kick', 'timeout']).default('softban'),
      logChannel: snowflake.nullable().default(null),
      safeRoles: z.array(snowflake).max(10).default([]),
    }),
    fields: [
      { key: 'trap', type: 'channel', label: { en: 'Trap channel', fr: 'Salon piège' }, help: { en: 'The button above creates it.', fr: 'Le bouton ci-dessus le crée.' } },
      { key: 'action', type: 'select', label: { en: 'What happens to who writes in it', fr: "Ce qui arrive à qui y écrit" }, options: [{ value: 'softban', label: { en: 'Kick and erase their last day of messages', fr: 'Expulser et effacer ses messages de la journée' } }, { value: 'ban', label: { en: 'Ban and erase their last day of messages', fr: 'Bannir et effacer ses messages de la journée' } }, { value: 'kick', label: { en: 'Kick', fr: 'Expulser' } }, { value: 'timeout', label: { en: 'Timeout for a week', fr: 'Sourdine pour une semaine' } }] },
      { key: 'logChannel', type: 'channel', label: { en: 'Staff log channel', fr: 'Salon des journaux du staff' } },
      { key: 'safeRoles', type: 'roles', label: { en: 'Roles that are never punished', fr: 'Rôles jamais punis' }, help: { en: 'People who can manage messages are always safe.', fr: 'Les personnes qui peuvent gérer les messages sont toujours à l\'abri.' } },
    ],
    actions: [{
      key: 'create', label: { en: 'Create the trap channel', fr: 'Créer le salon piège' }, help: { en: 'A visible channel with a clear warning. Then pick it below and save.', fr: 'Un salon visible avec un avertissement clair. Choisis-le ensuite plus bas et enregistre.' },
      async run({ cfg, guild, guildId }) {
        const ch = guild.channels.cache.get(cfg.trap) ?? await guild.channels.create({ name: '🍯┆do-not-write-here', type: ChannelType.GuildText, topic: T('Trap for spam bots. Do not write here.', "Piège à pourriel. N'écris pas ici."), permissionOverwrites: [{ id: guild.roles.everyone.id, allow: [P.ViewChannel, P.SendMessages] }, { id: guild.members.me.id, allow: [P.ViewChannel, P.SendMessages, P.ManageMessages] }] });
        await posts.publish(guildId, 'warning', ch, warning());
        return { message: `#${ch.name} · ${T('pick it in the settings and save', 'choisis-le dans les réglages et enregistre')}` };
      },
    }],
    events: {
      async messageCreate({ cfg, guildId }, m) {
        if (!cfg.trap || m.channelId !== cfg.trap || m.webhookId || !m.member || m.author.id === m.client.user.id) return;
        await m.delete().catch(() => {});
        if (m.member.permissions.has(P.ManageMessages) || cfg.safeRoles.some((r) => m.member.roles.cache.has(r)) || busy.has(m.author.id)) return;
        busy.add(m.author.id);
        setTimeout(() => busy.delete(m.author.id), 60_000).unref();
        const reason = 'Honeypot';
        const del = { reason, deleteMessageSeconds: 86400 };
        let ok = true;
        try {
          if (cfg.action === 'timeout') await m.member.timeout(7 * 86_400_000, reason);
          else if (cfg.action === 'kick') await m.member.kick(reason);
          else { await m.guild.members.ban(m.author, del); if (cfg.action === 'softban') await m.guild.members.unban(m.author.id, reason); }
        } catch { ok = false; }
        await send(guildId, cfg.logChannel, v2.msg(v2.card({ color: ok ? 0xf0b232 : 0xf23f43, parts: [
          v2.text(`### 🍯 ${m.author} (\`${m.author.username}\`)\n${ok ? `${T('Caught by the trap', 'Attrapé par le piège')}: **${cfg.action}**` : `⚠️ ${T('Caught, but the action failed: check the permissions of the bot.', "Attrapé, mais l'action a échoué : vérifie les permissions du bot.")}`}`),
          ok && cfg.action === 'ban' ? v2.row(v2.button(`honeypot:unban:${m.author.id}`, T('Unban', 'Débannir'), 'secondary')) : null,
        ] })));
      },
    },
    async interactions(i, { args: [what, id] }) {
      if (what !== 'unban' || !/^\d{17,20}$/.test(id)) return;
      if (!i.memberPermissions.has(P.BanMembers)) return i.reply({ content: T('You need the Ban Members permission.', 'Il te faut la permission Bannir des membres.'), flags: 64 });
      const ok = await i.guild.members.unban(id, `Honeypot, ${i.user.username}`).then(() => true, () => false);
      await i.update(v2.msg(v2.card({ parts: [v2.text(`### 🍯 <@${id}>\n${ok ? `✅ ${T('Unbanned by', 'Débanni par')} ${i.user}` : T('Not banned any more.', "N'est plus banni.")}`)] })));
    },
  };
};
