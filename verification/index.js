export default ({ z, discord, client, tr, v2 }) => {
  if (!v2) throw new Error('needs a newer GuildOP (Components V2 support). Update GuildOP first.');
  const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const emo = (s) => (s && (/^<a?:\w+:\d+>$/.test(s) || /[^\x00-\x7f]/.test(s)) ? s : undefined);
  const pending = new Map(); // userId -> { answer, until } for the captcha mode

  async function verify(i, cfg) {
    const ageDays = (Date.now() - i.user.createdTimestamp) / 86_400_000;
    if (cfg.minAccountDays && ageDays < cfg.minAccountDays) return i.reply({ content: T(`Your account is too new. Try again in ${Math.ceil(cfg.minAccountDays - ageDays)} day(s).`, `Ton compte est trop récent. Réessaie dans ${Math.ceil(cfg.minAccountDays - ageDays)} jour(s).`), flags: 64 });
    try {
      if (cfg.verifiedRoles.length) await i.member.roles.add(cfg.verifiedRoles);
      if (cfg.removeRoles.length) await i.member.roles.remove(cfg.removeRoles);
    } catch {
      return i.reply({ content: T('I cannot give that role. Move my role above it.', 'Je ne peux pas donner ce rôle. Place mon rôle au-dessus.'), flags: 64 });
    }
    const log = cfg.logChannel && i.guild.channels.cache.get(cfg.logChannel);
    if (log?.isTextBased()) await log.send(v2.msg(v2.card({ color: 0x23a559, parts: [v2.text(`✅ <@${i.user.id}> ${T('verified', 'vérifié')} · ${T('account created', 'compte créé')} <t:${Math.floor(i.user.createdTimestamp / 1000)}:R>`)] }))).catch(() => {});
    if (cfg.dmMessage) await i.user.send(cfg.dmMessage.replace(/\{server\}/g, i.guild.name)).catch(() => {});
    const done = { content: cfg.successMessage || T('✅ You are verified. Welcome!', '✅ Tu es vérifié. Bienvenue !'), flags: 64 };
    return i.replied || i.deferred ? i.followUp(done) : i.reply(done);
  }

  return {
    schema: z.object({
      mode: z.enum(['button', 'captcha']).default('button'),
      verifiedRoles: z.array(snowflake).max(5).default([]),
      removeRoles: z.array(snowflake).max(5).default([]),
      minAccountDays: z.number().int().min(0).max(365).default(0),
      kickAfterHours: z.number().int().min(0).max(720).default(0),
      logChannel: snowflake.nullable().default(null),
      successMessage: z.string().max(300).default(''),
      dmMessage: z.string().max(500).default(''),
      title: z.string().max(100).default('Verify'),
      text: z.string().max(1000).default('Press the button to confirm you are a person and get access to the server.'),
      color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#23a559'),
      image: z.string().max(500).default(''),
      buttonLabel: z.string().max(80).default('Verify me'),
      buttonEmoji: z.string().max(40).default('✅'),
    }),
    fields: [
      { type: 'group', label: { en: 'Rules', fr: 'Règles' } },
      { key: 'mode', type: 'select', label: { en: 'How members verify', fr: 'Comment les membres se vérifient' }, options: [
        { value: 'button', label: { en: 'One click', fr: 'Un clic' } }, { value: 'captcha', label: { en: 'Solve a small sum (stops simple bots)', fr: 'Résoudre un petit calcul (bloque les bots simples)' } }] },
      { key: 'verifiedRoles', type: 'roles', label: { en: 'Roles given when verified', fr: 'Rôles donnés à la vérification' } },
      { key: 'removeRoles', type: 'roles', label: { en: 'Roles removed when verified (e.g. Unverified)', fr: 'Rôles retirés à la vérification (ex. Non vérifié)' } },
      { key: 'minAccountDays', type: 'number', label: { en: 'Minimum Discord account age in days (0 = any)', fr: 'Âge minimum du compte Discord en jours (0 = aucun)' } },
      { key: 'kickAfterHours', type: 'number', label: { en: 'Remove members who did not verify after this many hours (0 = never)', fr: "Expulser les membres non vérifiés après ce nombre d'heures (0 = jamais)" }, help: { en: 'Needs "Remove roles" set to the role they get on join, or verified roles.', fr: 'Utilise les rôles de vérification pour savoir qui est vérifié.' } },
      { key: 'logChannel', type: 'channel', label: { en: 'Log channel (who verified)', fr: 'Salon de journal (qui a vérifié)' } },
      { key: 'successMessage', type: 'text', label: { en: 'Message shown after verifying (optional)', fr: 'Message après la vérification (optionnel)' } },
      { key: 'dmMessage', type: 'textarea', label: { en: 'Private message after verifying (optional)', fr: 'Message privé après la vérification (optionnel)' }, help: { en: 'Variable: {server}', fr: 'Variable : {server}' } },
      { type: 'group', label: { en: 'Panel look', fr: 'Apparence du panneau' } },
      { key: 'title', type: 'text', label: { en: 'Title', fr: 'Titre' } },
      { key: 'text', type: 'textarea', label: { en: 'Text', fr: 'Texte' } },
      { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
      { key: 'image', type: 'text', label: { en: 'Banner image URL (optional)', fr: "URL d'une bannière (optionnel)" } },
      { key: 'buttonLabel', type: 'text', label: { en: 'Button text', fr: 'Texte du bouton' } },
      { key: 'buttonEmoji', type: 'text', label: { en: 'Button emoji', fr: 'Émoji du bouton' } },
    ],
    actions: [{
      key: 'panel',
      channel: true,
      label: { en: 'Post the verification panel', fr: 'Publier le panneau de vérification' },
      help: { en: 'Save first. Posting again in the same channel updates the message.', fr: "Enregistre d'abord. Publier de nouveau dans le même salon met le message à jour." },
      async run({ cfg, guild, publish }) {
        if (!cfg.verifiedRoles.length && !cfg.removeRoles.length) throw Object.assign(new Error(T('Pick the verified role first.', "Choisis d'abord le rôle de vérification.")), { code: 400 });
        const head = `## ${cfg.title}\n${cfg.text}`;
        await publish(v2.msg(v2.card({ color: v2.hex(cfg.color, 0x23a559), parts: [cfg.image ? v2.gallery(cfg.image) : null, guild.iconURL() ? v2.section(head, v2.thumb(guild.iconURL({ size: 256 }))) : v2.text(head), v2.sep(), v2.row(v2.button('verification:go', cfg.buttonLabel, 'success', emo(cfg.buttonEmoji)))] })));
      },
    }],
    async interactions(i, { cfg, args }) {
      if (args[0] === 'go') {
        if (cfg.verifiedRoles.length && cfg.verifiedRoles.every((r) => i.member.roles.cache.has(r))) return i.reply({ content: T('You are already verified.', 'Tu es déjà vérifié.'), flags: 64 });
        if (cfg.mode === 'button') return verify(i, cfg);
        const a = 2 + Math.floor(Math.random() * 8), b = 2 + Math.floor(Math.random() * 8);
        pending.set(i.user.id, { answer: String(a + b), until: Date.now() + 5 * 60_000 });
        return i.showModal(new ModalBuilder().setCustomId('verification:answer').setTitle(T('Quick check', 'Petite vérification')).addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('a').setLabel(`${a} + ${b} = ?`).setStyle(TextInputStyle.Short).setMaxLength(3).setRequired(true))));
      }
      if (args[0] === 'answer') {
        const p = pending.get(i.user.id);
        pending.delete(i.user.id);
        if (!p || p.until < Date.now() || p.answer !== i.fields.getTextInputValue('a').trim()) return i.reply({ content: T('Wrong answer. Press the button to try again.', 'Mauvaise réponse. Appuie sur le bouton pour réessayer.'), flags: 64 });
        return verify(i, cfg);
      }
    },
    jobs: [{
      every: 30 * 60_000,
      async run({ cfg, guildId }) {
        if (!cfg.kickAfterHours || !cfg.verifiedRoles.length) return;
        const guild = client.guilds.cache.get(guildId);
        if (!guild?.members.me?.permissions.has('KickMembers')) return;
        const limit = Date.now() - cfg.kickAfterHours * 3600_000;
        for (const m of guild.members.cache.values()) {
          if (m.user.bot || !m.kickable || (m.joinedTimestamp ?? Infinity) > limit || m.permissions.has('Administrator')) continue;
          if (cfg.verifiedRoles.some((r) => m.roles.cache.has(r))) continue;
          await m.send(T(`You were removed from ${guild.name} because you did not verify in time. You can join again.`, `Tu as été retiré de ${guild.name} car tu ne t'es pas vérifié à temps. Tu peux revenir.`)).catch(() => {});
          await m.kick('Did not verify in time').catch(() => {});
        }
      },
    }],
  };
};
