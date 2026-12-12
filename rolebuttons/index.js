export default ({ z, discord, tr }) => {
  const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = discord;
  const roleOption = (n) => (o) => o.setName(`role${n}`).setDescription(`Role ${n}`).setRequired(n === 1);

  return {
    schema: z.object({}),
    fields: [],
    commands: [{
      data: new SlashCommandBuilder().setName('rolepanel').setDescription('Post a panel where members pick their roles with buttons')
        .setDescriptionLocalizations({ fr: 'Poster un panneau où les membres choisissent leurs rôles avec des boutons' })
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles).setContexts(0)
        .addStringOption((o) => o.setName('title').setDescription('Panel title').setMaxLength(100).setRequired(true))
        .addRoleOption(roleOption(1)).addRoleOption(roleOption(2)).addRoleOption(roleOption(3)).addRoleOption(roleOption(4)).addRoleOption(roleOption(5))
        .addStringOption((o) => o.setName('description').setDescription('Text under the title').setMaxLength(500)),
      async execute(i) {
        const roles = [1, 2, 3, 4, 5].map((n) => i.options.getRole(`role${n}`)).filter(Boolean);
        const me = i.guild.members.me;
        const bad = roles.find((r) => r.managed || r.id === i.guildId || r.position >= me.roles.highest.position);
        if (bad) return i.reply({ content: tr({ en: `I cannot give **${bad.name}**: it must be below my highest role.`, fr: `Je ne peux pas donner **${bad.name}** : il doit être sous mon rôle le plus haut.` }), flags: 64 });
        const embed = new EmbedBuilder().setColor(0x5865f2).setTitle(i.options.getString('title')).setDescription(i.options.getString('description') ?? tr({ en: 'Press a button to get or remove a role.', fr: 'Appuie sur un bouton pour avoir ou retirer un rôle.' }));
        const row = new ActionRowBuilder().addComponents(roles.map((r) => new ButtonBuilder().setCustomId(`rolebuttons:toggle:${r.id}`).setLabel(r.name.slice(0, 80)).setStyle(ButtonStyle.Secondary)));
        await i.channel.send({ embeds: [embed], components: [row] });
        await i.reply({ content: '✅', flags: 64 });
      },
    }],
    async interactions(i, { args }) {
      if (args[0] !== 'toggle') return;
      const role = i.guild.roles.cache.get(args[1]);
      if (!role) return i.reply({ content: tr({ en: 'This role no longer exists.', fr: "Ce rôle n'existe plus." }), flags: 64 });
      const has = i.member.roles.cache.has(role.id);
      try {
        await (has ? i.member.roles.remove(role) : i.member.roles.add(role));
      } catch {
        return i.reply({ content: tr({ en: 'I cannot change that role. Move my role above it.', fr: 'Je ne peux pas modifier ce rôle. Place mon rôle au-dessus.' }), flags: 64 });
      }
      await i.reply({ content: has ? tr({ en: `Removed **${role.name}**.`, fr: `**${role.name}** retiré.` }) : tr({ en: `You now have **${role.name}**.`, fr: `Tu as maintenant **${role.name}**.` }), flags: 64 });
    },
  };
};
