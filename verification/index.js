export default ({ fill, z, discord, client, db, tr, v2, can = [], logChannel, shared = (f) => f }) => {
  if (!v2) throw new Error('needs a newer GuildOP (Components V2 support). Update GuildOP first.');
  const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ChannelType, OverwriteType, PermissionFlagsBits: P } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const emo = (s) => (s && (/^<a?:\w+:\d+>$/.test(s) || /[^\x00-\x7f]/.test(s)) ? s : undefined);
  const pending = new Map(); // userId -> { answer, until }, for the sum and the code
  const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // without the ones that look alike

  // The panel as a message.
  const panel = shared((cfg, guild) => {
    const head = `## ${cfg.title}\n${cfg.text}`;
    return v2.msg(v2.card({ color: v2.hex(cfg.color, 0x23a559), parts: [cfg.image ? v2.gallery(cfg.image) : null, guild.iconURL() ? v2.section(head, v2.thumb(guild.iconURL({ size: 256 }), T('Server icon', 'Icône du serveur'))) : v2.text(head), v2.sep(), v2.row(v2.button('verification:go', cfg.buttonLabel, 'success', emo(cfg.buttonEmoji)))] }));
  });

  // The role of newcomers sees nothing but the verification channel. Members who are already here do not have it, so
  // nothing changes for them.
  const hide = (channel, roleId) => channel.permissionOverwrites.edit(roleId, { ViewChannel: false }, { reason: 'Verification', type: OverwriteType.Role });
  const hidden = (channel, roleId) => channel.permissionOverwrites.cache.get(roleId)?.deny.has(P.ViewChannel);
  async function hideAll(guild, roleId, except) {
    let failed = 0;
    // Categories first: a channel made in one later starts hidden too.
    const list = [...guild.channels.cache.values()].filter((c) => c.permissionOverwrites && !c.isThread() && c.id !== except && !hidden(c, roleId)).sort((a, b) => (b.type === ChannelType.GuildCategory) - (a.type === ChannelType.GuildCategory));
    for (const c of list) await hide(c, roleId).catch(() => { failed++; });
    return failed;
  }

  // A role that gives no power, found again by its name so that running the setup twice makes one.
  async function plainRole(guild, id, name) {
    const known = id && guild.roles.cache.get(id);
    if (known) return known;
    const same = guild.roles.cache.find((r) => r.name === name && !r.managed && r.editable && r.permissions.bitfield === 0n);
    return same ?? guild.roles.create({ name, permissions: [], reason: 'Verification' });
  }

  async function setup({ cfg, guild, body, publish, save }) {
    const me = guild.members.me;
    if (!me.permissions.has([P.ManageRoles, P.ManageChannels])) throw Object.assign(new Error(T('The bot needs Manage Roles and Manage Channels.', 'Le bot a besoin de Gérer les rôles et Gérer les salons.')), { status: 400 });
    const verified = await plainRole(guild, cfg.verifiedRoles[0], T('Verified', 'Vérifié'));
    const waiting = await plainRole(guild, cfg.joinRole, T('Not verified', 'Non vérifié'));
    const name = `✅┆${T('verification', 'vérification')}`;
    const channel = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name === name) ?? await guild.channels.create({
      name, type: ChannelType.GuildText, position: 0, reason: 'Verification',
      permissionOverwrites: [
        { id: guild.id, deny: [P.ViewChannel, P.SendMessages] },
        { id: waiting.id, allow: [P.ViewChannel, P.ReadMessageHistory], deny: [P.SendMessages] },
        { id: client.user.id, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory] },
      ],
    });
    let log = cfg.logChannel && guild.channels.cache.get(cfg.logChannel);
    if (!log && body.log) log = await logChannel(guild, `🛂┆${T('verified', 'vérifiés')}`);
    // The panel stands before anyone loses sight of anything.
    await publish(panel(cfg, guild), 'panel', channel);
    save({ verifiedRoles: cfg.verifiedRoles.length ? cfg.verifiedRoles : [verified.id], joinRole: waiting.id, logChannel: log?.id ?? cfg.logChannel }, true);
    const work = hideAll(guild, waiting.id, channel.id);
    let timer;
    const failed = await Promise.race([work, new Promise((r) => { timer = setTimeout(r, 15_000, null); })]);
    clearTimeout(timer);
    const about = fill(T('Newcomers get @{name} and only see #{name2} until they verify. Members who are already here keep everything.', 'Les nouveaux reçoivent @{name} et ne voient que #{name2} avant de se vérifier. Les membres déjà présents gardent tout.'), { name: waiting.name, name2: channel.name });
    return { message: [about, failed === null ? T('The other channels are still being hidden, give it a minute.', 'Les autres salons se cachent encore, laisse une minute.') : failed ? fill(T('I could not hide {n} channels: check my permissions there.', "Je n'ai pas pu cacher {n} salons : vérifie mes permissions dans ceux-ci."), { n: failed }) : null].filter(Boolean).join('\n') };
  }

  async function verify(i, cfg) {
    const ageDays = (Date.now() - i.user.createdTimestamp) / 86_400_000;
    if (cfg.minAccountDays && ageDays < cfg.minAccountDays) {
      const ok = `<t:${Math.floor(i.user.createdTimestamp / 1000) + cfg.minAccountDays * 86400}:R>`;
      return i.reply({ content: fill(T('Your account is too new. You can verify {ok}.', 'Ton compte est trop récent. Tu pourras te vérifier {ok}.'), { ok }), flags: 64 });
    }
    try {
      if (cfg.verifiedRoles.length) await i.member.roles.add(cfg.verifiedRoles);
      const gone = [...cfg.removeRoles, cfg.joinRole].filter((r) => r && i.member.roles.cache.has(r));
      if (gone.length) await i.member.roles.remove(gone);
    } catch {
      return i.reply({ content: T('I cannot give that role. Move my role above it.', 'Je ne peux pas donner ce rôle. Place mon rôle au-dessus.'), flags: 64 });
    }
    const log = cfg.logChannel && i.guild.channels.cache.get(cfg.logChannel);
    if (log?.isTextBased()) await log.send(shared(() => v2.msg(v2.card({ color: 0x23a559, parts: [v2.text(`✅ <@${i.user.id}> ${T('verified', 'vérifié')} · ${T('account created', 'compte créé')} <t:${Math.floor(i.user.createdTimestamp / 1000)}:R>`)] })))()).catch(() => {});
    if (cfg.dmMessage) await i.user.send(cfg.dmMessage.replace(/\{server\}/g, i.guild.name)).catch(() => {});
    const done = { content: cfg.successMessage || T('✅ You are verified. Welcome!', '✅ Tu es vérifié. Bienvenue !'), flags: 64 };
    return i.replied || i.deferred ? i.followUp(done) : i.reply(done);
  }

  return {
    memberLanguage: true,
    schema: z.object({
      mode: z.enum(['button', 'captcha', 'code']).default('button'),
      verifiedRoles: z.array(snowflake).max(5).default([]),
      removeRoles: z.array(snowflake).max(5).default([]),
      joinRole: snowflake.nullable().default(null),
      minAccountDays: z.number().int().min(0).max(365).default(0),
      kickAfterHours: z.number().int().min(0).max(720).default(0),
      logChannel: snowflake.nullable().default(null),
      successMessage: z.string().max(300).default(''),
      dmMessage: z.string().max(500).default(''),
      title: z.string().max(100).default(() => tr({ en: 'Verify' })),
      text: z.string().max(1000).default(() => tr({ en: 'Press the button to confirm you are a person and get access to the server.' })),
      color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#23a559'),
      image: z.string().max(500).default(''),
      buttonLabel: z.string().max(80).default(() => tr({ en: 'Verify me' })),
      buttonEmoji: z.string().max(40).default('✅'),
    }),
    fields: [
      { type: 'group', label: { en: 'Rules', fr: 'Règles' } },
      { key: 'mode', type: 'select', label: { en: 'How members verify', fr: 'Comment les membres se vérifient' }, options: [
        { value: 'button', label: { en: 'One click', fr: 'Un clic' } }, { value: 'captcha', label: { en: 'Solve a small sum (stops simple bots)', fr: 'Résoudre un petit calcul (bloque les bots simples)' } }, { value: 'code', label: { en: 'Copy a random code', fr: 'Recopier un code au hasard' } }] },
      { key: 'verifiedRoles', type: 'roles', label: { en: 'Roles given when verified', fr: 'Rôles donnés à la vérification' } },
      { key: 'removeRoles', type: 'roles', label: { en: 'Roles removed when verified (e.g. Unverified)', fr: 'Rôles retirés à la vérification (ex. Non vérifié)' } },
      { key: 'joinRole', type: 'role', label: { en: 'Role of newcomers until they verify (optional)', fr: "Rôle des nouveaux jusqu'à la vérification (optionnel)" }, help: { en: 'Given on arrival, taken away when they verify. The full setup hides every other channel from it.', fr: "Donné à l'arrivée, retiré à la vérification. L'installation complète lui cache tous les autres salons." } },
      { key: 'minAccountDays', type: 'number', label: { en: 'Minimum age of the Discord account (0 = any)', fr: 'Âge minimum du compte Discord (0 = aucun)' } },
      { key: 'kickAfterHours', type: 'number', label: { en: 'Remove newcomers who did not verify after (0 = never)', fr: 'Expulser les nouveaux qui ne se sont pas vérifiés après (0 = jamais)' }, help: { en: 'Only people who join after you turn this on. Members who are already here are never removed.', fr: "Seulement les personnes qui arrivent après l'activation. Les membres déjà présents ne sont jamais expulsés." } },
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
    actions: [...(can.includes('save') ? [{
      key: 'setup',
      label: { en: 'Set up everything', fr: 'Tout installer' },
      help: { en: 'Makes the verification channel and two roles, posts the panel, hides the other channels from newcomers, and turns the module on. Members who are already here notice nothing.', fr: "Crée le salon de vérification et deux rôles, publie le panneau, cache les autres salons aux nouveaux et active le module. Les membres déjà présents ne remarquent rien." },
      fields: [{ key: 'log', type: 'bool', default: true, label: { en: 'Also make a log channel, with the other logs', fr: 'Créer aussi un salon de journal, avec les autres journaux' } }],
      run: setup,
    }] : []), {
      key: 'panel',
      channel: true, preview: true,
      label: { en: 'Post the verification panel', fr: 'Publier le panneau de vérification' },
      help: { en: 'Save first. Posting again in the same channel updates the message.', fr: "Enregistre d'abord. Publier de nouveau dans le même salon met le message à jour." },
      async run({ cfg, guild, publish }) {
        if (!cfg.verifiedRoles.length && !cfg.removeRoles.length) throw Object.assign(new Error(T('Pick the verified role first.', "Choisis d'abord le rôle de vérification.")), { code: 400 });
        await publish(panel(cfg, guild));
      },
    }],
    events: {
      async guildMemberAdd({ cfg }, member) {
        if (cfg.joinRole && !member.user.bot) await member.roles.add(cfg.joinRole, 'Verification');
      },
      // A channel made outside a hidden category would be open to newcomers.
      async channelCreate({ cfg, guildId }, channel) {
        const ours = db.get("SELECT channel_id FROM module_posts WHERE guild_id = ? AND module = 'verification' AND key = 'panel'", guildId)?.channel_id;
        const all = channel.guild.channels.cache.filter((c) => c.permissionOverwrites && !c.isThread() && c.id !== channel.id && c.id !== ours);
        // Only where the setup hid the server: with a role that hides nothing, nothing is touched.
        if (!cfg.joinRole || !all.size || channel.id === ours || hidden(channel, cfg.joinRole) || all.filter((c) => hidden(c, cfg.joinRole)).size * 2 < all.size) return;
        await hide(channel, cfg.joinRole);
      },
    },
    async interactions(i, { cfg, args }) {
      if (args[0] === 'go') {
        if (cfg.verifiedRoles.length && cfg.verifiedRoles.every((r) => i.member.roles.cache.has(r))) return i.reply({ content: T('You are already verified.', 'Tu es déjà vérifié.'), flags: 64 });
        if (cfg.mode === 'button') return verify(i, cfg);
        if (cfg.mode === 'code') {
          const code = Array.from({ length: 6 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
          pending.set(i.user.id, { answer: code, until: Date.now() + 5 * 60_000 });
          return i.reply({ ...v2.msg(v2.card({ color: v2.hex(cfg.color, 0x23a559), parts: [v2.text(`${T('Your code, good for 5 minutes:', 'Ton code, bon pour 5 minutes :')}\n# ${code.split('').join(' ')}`), v2.row(v2.button('verification:type', T('Type the code', 'Écrire le code'), 'primary', '⌨️'))] }), { ephemeral: true }) });
        }
        const a = 2 + Math.floor(Math.random() * 8), b = 2 + Math.floor(Math.random() * 8);
        pending.set(i.user.id, { answer: String(a + b), until: Date.now() + 5 * 60_000 });
        return i.showModal(new ModalBuilder().setCustomId('verification:answer').setTitle(T('Quick check', 'Petite vérification')).addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('a').setLabel(`${a} + ${b} = ?`).setStyle(TextInputStyle.Short).setMaxLength(3).setRequired(true))));
      }
      if (args[0] === 'type') {
        return i.showModal(new ModalBuilder().setCustomId('verification:answer').setTitle(T('Quick check', 'Petite vérification')).addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('a').setLabel(T('The code you just got', 'Le code que tu viens de recevoir')).setStyle(TextInputStyle.Short).setMaxLength(12).setRequired(true))));
      }
      if (args[0] === 'answer') {
        const p = pending.get(i.user.id);
        pending.delete(i.user.id);
        if (!p || p.until < Date.now() || p.answer !== i.fields.getTextInputValue('a').replace(/\s/g, '').toUpperCase()) return i.reply({ content: T('Wrong answer. Press the button to try again.', 'Mauvaise réponse. Appuie sur le bouton pour réessayer.'), flags: 64 });
        return verify(i, cfg);
      }
    },
    tables: ['verification_state'],
    migrations: ['CREATE TABLE verification_state (guild_id TEXT PRIMARY KEY, since INTEGER NOT NULL, last_run INTEGER NOT NULL);'],
    jobs: [{
      every: 30 * 60_000,
      async run({ cfg, guildId }) {
        if (!cfg.kickAfterHours || !cfg.verifiedRoles.length) return void db.run('DELETE FROM verification_state WHERE guild_id = ?', guildId);
        // Members who were here before the rule are never touched. A pause (module or bot off for more than two hours)
        // starts the count again: people who joined during the pause may never have seen the panel.
        const state = db.get('SELECT since, last_run FROM verification_state WHERE guild_id = ?', guildId);
        const since = state && Date.now() - state.last_run < 2 * 3600_000 ? state.since : Date.now();
        db.run('INSERT INTO verification_state (guild_id, since, last_run) VALUES (?, ?, ?) ON CONFLICT(guild_id) DO UPDATE SET since = excluded.since, last_run = excluded.last_run', guildId, since, Date.now());
        const guild = client.guilds.cache.get(guildId);
        if (!guild?.members.me?.permissions.has('KickMembers')) return;
        const limit = Date.now() - cfg.kickAfterHours * 3600_000;
        for (const m of guild.members.cache.values()) {
          if (m.user.bot || !m.kickable || (m.joinedTimestamp ?? Infinity) > limit || m.joinedTimestamp < since || m.permissions.has('Administrator')) continue;
          if (cfg.verifiedRoles.some((r) => m.roles.cache.has(r))) continue;
          await m.send(fill(T('You were removed from {name} because you did not verify in time. You can join again.', "Tu as été retiré de {name} car tu ne t'es pas vérifié à temps. Tu peux revenir."), { name: guild.name })).catch(() => {});
          await m.kick('Did not verify in time').catch(() => {});
        }
      },
    }],
  };
};
