export default ({ z, discord, tr }) => {
  const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);

  return {
    schema: z.object({
      verifiedRoles: z.array(snowflake).max(5).default([]),
      removeRoles: z.array(snowflake).max(5).default([]),
      minAccountDays: z.number().int().min(0).max(365).default(0),
      title: z.string().max(100).default('Verify'),
      text: z.string().max(500).default('Press the button to confirm you are a person and get access to the server.'),
    }),
    fields: [
      { key: 'verifiedRoles', type: 'roles', label: { en: 'Roles given when verified', fr: 'Rôles donnés à la vérification' } },
      { key: 'removeRoles', type: 'roles', label: { en: 'Roles removed when verified (e.g. Unverified)', fr: 'Rôles retirés à la vérification (ex. Non vérifié)' } },
      { key: 'minAccountDays', type: 'number', label: { en: 'Minimum Discord account age in days (0 = any)', fr: "Âge minimum du compte Discord en jours (0 = aucun)" }, min: 0, max: 365 },
      { key: 'title', type: 'text', label: { en: 'Panel title', fr: 'Titre du panneau' } },
      { key: 'text', type: 'textarea', label: { en: 'Panel text', fr: 'Texte du panneau' } },
    ],
    commands: [{
      data: new SlashCommandBuilder().setName('verifypanel').setDescription('Post the verification button here').setDescriptionLocalizations({ fr: 'Poster le bouton de vérification ici' })
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild).setContexts(0),
      async execute(i, { cfg }) {
        if (!cfg.verifiedRoles.length) return i.reply({ content: tr({ en: 'Pick the verified role in the module settings first.', fr: "Choisis d'abord le rôle de vérification dans les réglages du module." }), flags: 64 });
        const embed = new EmbedBuilder().setColor(0x23a559).setTitle(cfg.title).setDescription(cfg.text);
        await i.channel.send({ embeds: [embed], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('verification:go').setLabel(tr({ en: 'Verify me', fr: 'Me vérifier' })).setStyle(ButtonStyle.Success))] });
        await i.reply({ content: '✅', flags: 64 });
      },
    }],
    async interactions(i, { cfg, args }) {
      if (args[0] !== 'go') return;
      const ageDays = (Date.now() - i.user.createdTimestamp) / 86_400_000;
      if (cfg.minAccountDays && ageDays < cfg.minAccountDays) return i.reply({ content: tr({ en: `Your account is too new. Try again in ${Math.ceil(cfg.minAccountDays - ageDays)} day(s).`, fr: `Ton compte est trop récent. Réessaie dans ${Math.ceil(cfg.minAccountDays - ageDays)} jour(s).` }), flags: 64 });
      if (cfg.verifiedRoles.every((r) => i.member.roles.cache.has(r))) return i.reply({ content: tr({ en: 'You are already verified.', fr: 'Tu es déjà vérifié.' }), flags: 64 });
      try {
        await i.member.roles.add(cfg.verifiedRoles);
        if (cfg.removeRoles.length) await i.member.roles.remove(cfg.removeRoles);
      } catch {
        return i.reply({ content: tr({ en: 'I cannot give that role. Move my role above it.', fr: 'Je ne peux pas donner ce rôle. Place mon rôle au-dessus.' }), flags: 64 });
      }
      await i.reply({ content: tr({ en: '✅ You are verified. Welcome!', fr: '✅ Tu es vérifié. Bienvenue !' }), flags: 64 });
    },
  };
};
