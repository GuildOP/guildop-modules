export default ({ z, discord, tr, v2, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { SlashCommandBuilder, ContextMenuCommandBuilder, ApplicationCommandType, StringSelectMenuBuilder, ActionRowBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  // Staff powers are never handed out by a button, whatever the settings say.
  const POWER = ['Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'ManageWebhooks', 'BanMembers', 'KickMembers', 'ModerateMembers'];
  const emo = (s) => (/^<a?:\w+:\d+>$/.test(s) || /\p{Extended_Pictographic}/u.test(s) ? s : undefined);
  const mine = (i, cfg) => cfg.actions.filter((a) => a.allowed.some((r) => i.member.roles.cache.has(r)));

  async function open(i, cfg, member) {
    const list = mine(i, cfg);
    if (!list.length) return i.reply({ content: T('You have no role action.', "Tu n'as aucune action de rôle."), flags: 64 });
    if (!member || member.user.bot) return i.reply({ content: T('Pick a member of the server.', 'Choisis un membre du serveur.'), flags: 64 });
    const menu = new StringSelectMenuBuilder().setCustomId(`rolemanager:do:${member.id}`).setPlaceholder(T('Pick an action', 'Choisis une action')).addOptions(list.map((a) => ({ label: a.name, value: a.key, ...(emo(a.emoji) ? { emoji: a.emoji } : {}) })));
    return i.reply(v2.msg(v2.card({ parts: [v2.section(`### 🏷️ ${member}\n${T('What do you want to do?', 'Que veux-tu faire ?')}`, v2.thumb(member.displayAvatarURL({ size: 128 }), T('Avatar', 'Photo de profil'))), new ActionRowBuilder().addComponents(menu)] }), { ephemeral: true }));
  }

  return {
    schema: z.object({
      logChannel: snowflake.nullable().default(null),
      actions: z.array(z.object({ key: z.string().regex(/^[a-z0-9]{2,12}$/), name: z.string().trim().min(1).max(60), emoji: z.string().max(64).default('🏷️'), allowed: z.array(snowflake).max(10).default([]), add: z.array(snowflake).max(10).default([]), remove: z.array(snowflake).max(10).default([]) })).max(25).default([]),
    }),
    fields: [
      { key: 'logChannel', type: 'channel', label: { en: 'Log channel', fr: 'Salon des journaux' } },
      { key: 'actions', type: 'list', idKey: 'key', itemLabel: 'name', max: 25, label: { en: 'Actions', fr: 'Actions' }, addLabel: { en: 'Add an action', fr: 'Ajouter une action' }, blank: { name: '', emoji: '🏷️', allowed: [], add: [], remove: [] },
        help: { en: 'Example: "Recruit" gives Member and removes Applicant, usable by Recruiters who do not have Manage Roles.', fr: 'Exemple : « Recruter » donne Membre et retire Candidat, utilisable par les Recruteurs sans la permission Gérer les rôles.' },
        fields: [
          { key: 'name', type: 'text', label: { en: 'Name', fr: 'Nom' } }, { key: 'emoji', type: 'text', label: { en: 'Emoji', fr: 'Émoji' } },
          { key: 'allowed', type: 'roles', label: { en: 'Who can use it', fr: "Qui peut l'utiliser" } }, { key: 'add', type: 'roles', label: { en: 'Roles to give', fr: 'Rôles à donner' } }, { key: 'remove', type: 'roles', label: { en: 'Roles to remove', fr: 'Rôles à retirer' } },
        ] },
    ],
    commands: [
      { data: new SlashCommandBuilder().setName('role').setDescription('Run a role action on a member').setDescriptionLocalizations({ fr: 'Lancer une action de rôle sur un membre' }).addUserOption((o) => o.setName('user').setDescription('Member').setDescriptionLocalizations({ fr: 'Membre' }).setRequired(true)).setContexts(0), execute: (i, { cfg }) => open(i, cfg, i.options.getMember('user')) },
      { data: new ContextMenuCommandBuilder().setName('Role actions').setNameLocalizations({ fr: 'Actions de rôle' }).setType(ApplicationCommandType.User).setContexts(0), execute: (i, { cfg }) => open(i, cfg, i.targetMember) },
    ],
    async interactions(i, { cfg, args: [what, userId] }) {
      const a = what === 'do' && mine(i, cfg).find((x) => x.key === i.values?.[0]);
      if (!a) return i.reply({ content: T('You cannot do that.', 'Tu ne peux pas faire cela.'), flags: 64 });
      await i.deferUpdate();
      const m = await i.guild.members.fetch(userId).catch(() => null);
      const ok = (id) => { const r = i.guild.roles.cache.get(id); return r?.editable && !r.permissions.any(POWER); };
      const done = m && await (async () => {
        const add = a.add.filter(ok), remove = a.remove.filter(ok);
        if (add.length) await m.roles.add(add, `${a.name} · ${i.user.username}`);
        if (remove.length) await m.roles.remove(remove, `${a.name} · ${i.user.username}`);
        return add.length + remove.length === a.add.length + a.remove.length ? 'ok' : 'partly';
      })().catch(() => null);
      const text = !done ? `❌ ${T('The roles could not be changed.', "Les rôles n'ont pas pu être modifiés.")}` : `✅ **${a.name}** · ${m}${done === 'partly' ? `\n⚠️ ${T('Some roles were skipped: above the bot, or with staff powers.', 'Certains rôles ont été ignorés : au-dessus du bot, ou avec des pouvoirs de staff.')}` : ''}`;
      await i.editReply(v2.msg(v2.card({ parts: [v2.text(text)] })));
      if (done) await send(i.guildId, cfg.logChannel, { content: `🏷️ ${i.user} · **${a.name}** · ${m}`, allowedMentions: { parse: [] } });
    },
  };
};
