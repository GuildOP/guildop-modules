export default ({ fill, z, discord, client, db, tr, v2, shared = (f) => f }) => {
  if (!v2) throw new Error('needs a newer GuildOP (Components V2 support). Update GuildOP first.');
  const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, SlashCommandBuilder, PermissionFlagsBits: P } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const now = () => Math.floor(Date.now() / 1000);
  const COLORS = { open: 0x5865f2, approved: 0x23a559, denied: 0xf23f43, considering: 0xf0b232 };
  const LABEL = { open: ['Suggestion', 'Suggestion'], approved: ['Approved', 'Approuvée'], denied: ['Denied', 'Refusée'], considering: ['Being considered', 'À l\'étude'] };
  const emo = (s) => (s && (/^<a?:\w+:\d+>$/.test(s) || /[^\x00-\x7f]/.test(s)) ? s : undefined);
  const isStaff = (m, cfg) => m.permissions.has(P.ManageGuild) || cfg.staffRoles.some((r) => m.roles.cache.has(r));
  const vote = (id, v) => db.get('SELECT COUNT(*) AS n FROM suggestion_votes WHERE suggestion_id = ? AND vote = ?', id, v).n;

  const bar = v2.bar ?? ((n, total, { on, off, size }) => `${on.repeat(Math.round((n / (total || 1)) * size))}${off.repeat(size - Math.round((n / (total || 1)) * size))}\n`);

  // Everyone reads the card, so it stays in the language of the site.
  const render = shared((s, cfg, author) => {
    const open = s.status === 'open' || s.status === 'considering';
    const up = vote(s.id, 'up'), down = vote(s.id, 'down');
    const total = up + down;
    const head = `### #${s.id} · ${T(...LABEL[s.status])}\n${s.text}`;
    const who = cfg.anonymous ? '' : `-# ${T('by', 'par')} <@${s.user_id}>`;
    const parts = [
      author && !cfg.anonymous ? v2.section(head, v2.thumb(author.displayAvatarURL({ size: 128 }), fill(T('Avatar of {name}', 'Photo de {name}'), { name: author.username }))) : v2.text(head),
      who ? v2.text(who) : null,
      v2.sep(),
      v2.text(`${total ? bar(up, total, { size: 10, on: '🟩', off: '🟥' }) : bar(0, 1, { size: 10, on: '⬜', off: '⬜' })}👍 **${up}** · 👎 **${down}**`),
      s.reason ? v2.text(`**${T('Staff answer', 'Réponse du personnel')}**\n${s.reason}`) : null,
      v2.row(
        v2.button(`suggestions:vote:${s.id}:up`, String(up), 'success', emo(cfg.upEmoji)).setDisabled(!open),
        v2.button(`suggestions:vote:${s.id}:down`, String(down), 'danger', emo(cfg.downEmoji)).setDisabled(!open),
        open ? v2.button(`suggestions:review:${s.id}`, T('Review', 'Traiter'), 'secondary', '🛡️') : null,
      ),
    ];
    return v2.msg(v2.card({ color: COLORS[s.status], parts }));
  });

  async function post(guild, cfg, user, text) {
    const ch = cfg.channel && guild.channels.cache.get(cfg.channel);
    if (!ch?.isTextBased()) throw new Error(T('The suggestions channel is not set up yet.', "Le salon des suggestions n'est pas encore configuré."));
    const id = Number(db.run('INSERT INTO suggestions (guild_id, user_id, text, created_at) VALUES (?, ?, ?, ?)', guild.id, user.id, text.slice(0, 1500), now()).lastInsertRowid);
    const msg = await ch.send(render(db.get('SELECT * FROM suggestions WHERE id = ?', id), cfg, user));
    db.run('UPDATE suggestions SET channel_id = ?, message_id = ? WHERE id = ?', ch.id, msg.id, id);
    if (cfg.createThread) await msg.startThread({ name: `#${id} ${text.slice(0, 60)}` }).catch(() => {});
    return { id, ch };
  }

  const decide = shared(async (i, cfg, s, status, reason) => {
    db.run('UPDATE suggestions SET status = ?, reason = ? WHERE id = ?', status, reason, s.id);
    const msg = await i.guild.channels.cache.get(s.channel_id)?.messages.fetch(s.message_id).catch(() => null);
    const author = await client.users.fetch(s.user_id).catch(() => null);
    await msg?.edit(render({ ...s, status, reason }, cfg, author));
    if (status !== 'considering' && cfg.resultChannel) {
      const out = i.guild.channels.cache.get(cfg.resultChannel);
      await out?.send?.({ ...v2.msg(v2.card({ color: COLORS[status], parts: [v2.text(`**#${s.id} · ${T(...LABEL[status])}**\n${s.text}${reason ? `\n\n> ${reason}` : ''}`), msg ? v2.row(v2.button(msg.url, T('Open', 'Ouvrir'))) : null] })) }).catch(() => {});
    }
    if (cfg.dmAuthor && author) await author.send(`${T('Your suggestion', 'Ta suggestion')} #${s.id} — **${T(...LABEL[status])}**${reason ? `\n> ${reason}` : ''}`).catch(() => {});
  });

  async function send(i, cfg, text) {
    await i.deferReply({ flags: 64 });
    try {
      const { id, ch } = await post(i.guild, cfg, i.user, text);
      return i.editReply({ content: `✅ #${id} → ${ch}` });
    } catch (e) { return i.editReply({ content: e.message }); }
  }

  const modal = () => new ModalBuilder().setCustomId('suggestions:new').setTitle(T('New suggestion', 'Nouvelle suggestion')).addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('text').setLabel(T('Your idea', 'Ton idée')).setStyle(TextInputStyle.Paragraph).setMaxLength(1500).setRequired(true)));

  return {
    schema: z.object({
      channel: snowflake.nullable().default(null),
      resultChannel: snowflake.nullable().default(null),
      staffRoles: z.array(snowflake).max(10).default([]),
      autoChannel: z.boolean().default(false),
      anonymous: z.boolean().default(false),
      createThread: z.boolean().default(false),
      dmAuthor: z.boolean().default(true),
      upEmoji: z.string().max(40).default('👍'),
      downEmoji: z.string().max(40).default('👎'),
      panelTitle: z.string().max(100).default(() => tr({ en: 'Suggestions' })),
      panelText: z.string().max(1000).default(() => tr({ en: 'Got an idea for the server? Press the button and tell us.' })),
      buttonLabel: z.string().max(80).default(() => tr({ en: 'Make a suggestion' })),
    }),
    fields: [
      { key: 'channel', type: 'channel', label: { en: 'Suggestions channel', fr: 'Salon des suggestions' } },
      { key: 'resultChannel', type: 'channel', label: { en: 'Channel for approved and denied ones (optional)', fr: 'Salon des suggestions traitées (optionnel)' } },
      { key: 'staffRoles', type: 'roles', label: { en: 'Roles that can review suggestions (besides Manage Server)', fr: 'Rôles qui peuvent traiter les suggestions (en plus de Gérer le serveur)' } },
      { key: 'autoChannel', type: 'bool', label: { en: 'Every message in the suggestions channel becomes a suggestion', fr: 'Chaque message du salon des suggestions devient une suggestion' }, help: { en: 'Needs MESSAGE_CONTENT=1.', fr: 'Nécessite MESSAGE_CONTENT=1.' } },
      { key: 'anonymous', type: 'bool', label: { en: 'Hide the author', fr: "Cacher l'auteur" } },
      { key: 'createThread', type: 'bool', label: { en: 'Open a discussion thread on each suggestion', fr: 'Ouvrir un fil de discussion sur chaque suggestion' } },
      { key: 'dmAuthor', type: 'bool', label: { en: 'Tell the author by DM when staff answers', fr: "Prévenir l'auteur en privé quand le personnel répond" } },
      { key: 'upEmoji', type: 'text', label: { en: 'Upvote emoji', fr: 'Émoji pour' } },
      { key: 'downEmoji', type: 'text', label: { en: 'Downvote emoji', fr: 'Émoji contre' } },
      { key: 'panelTitle', type: 'text', label: { en: 'Panel title', fr: 'Titre du panneau' } },
      { key: 'panelText', type: 'textarea', label: { en: 'Panel text', fr: 'Texte du panneau' } },
      { key: 'buttonLabel', type: 'text', label: { en: 'Panel button text', fr: 'Texte du bouton' } },
    ],
    previews: ({ cfg, member }) => [{ label: { en: 'A suggestion', fr: 'Une suggestion' }, payload: () => render({ id: 0, user_id: member.id, text: T('Add a music channel', 'Ajouter un salon de musique'), status: 'open', reason: '' }, cfg, member.user) }],
    actions: [{
      key: 'panel',
      channel: true, preview: true,
      label: { en: 'Post the "make a suggestion" button', fr: 'Publier le bouton « faire une suggestion »' },
      help: { en: 'Members press it, fill a small form, and the suggestion appears in the suggestions channel.', fr: 'Les membres appuient, remplissent un petit formulaire et la suggestion apparaît dans le salon des suggestions.' },
      async run({ cfg, publish }) {
        await publish(v2.msg(v2.card({ parts: [v2.text(`## ${cfg.panelTitle}\n${cfg.panelText}`), v2.sep(), v2.row(v2.button('suggestions:ask', cfg.buttonLabel, 'primary', '💡'))] })));
      },
    }],
    userData: [
      { table: 'suggestions', column: 'user_id', onDelete: 'anonymize', label: { en: 'Your suggestions', fr: 'Tes suggestions' } },
      { table: 'suggestion_votes', column: 'user_id', label: { en: 'Your votes on suggestions', fr: 'Tes votes sur les suggestions' } },
    ],
    memberLanguage: true,
    commands: [{
      data: new SlashCommandBuilder().setName('suggest').setNameLocalizations({ fr: 'suggérer' }).setDescription('Share an idea for the server').setDescriptionLocalizations({ fr: 'Proposer une idée pour le serveur' }).setContexts(0)
        .addStringOption((o) => o.setName('idea').setNameLocalizations({ fr: 'idée' }).setDescription('Your idea (empty = a bigger form)').setDescriptionLocalizations({ fr: 'Ton idée (vide = un plus grand formulaire)' }).setMaxLength(1500)),
      execute(i, { cfg }) { const text = i.options.getString('idea')?.trim(); return text ? send(i, cfg, text) : i.showModal(modal()); },
    }],
    tables: ['suggestions', 'suggestion_votes'],
    migrations: [
      `CREATE TABLE suggestions (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, channel_id TEXT, message_id TEXT, text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
       CREATE TABLE suggestion_votes (suggestion_id INTEGER NOT NULL, user_id TEXT NOT NULL, vote TEXT NOT NULL, PRIMARY KEY (suggestion_id, user_id));`,
    ],
    events: {
      async messageCreate({ cfg }, message) {
        if (!cfg.autoChannel || message.author.bot || message.channelId !== cfg.channel || !message.content) return;
        await post(message.guild, cfg, message.author, message.content).catch(() => {});
        await message.delete().catch(() => {});
      },
    },
    async interactions(i, { cfg, args }) {
      const [kind, id, arg] = args;
      if (kind === 'ask') return i.showModal(modal());
      if (kind === 'new') {
        return send(i, cfg, i.fields.getTextInputValue('text'));
      }
      const s = db.get('SELECT * FROM suggestions WHERE id = ? AND guild_id = ?', Number(id), i.guildId);
      if (!s) return i.reply({ content: T('Unknown suggestion.', 'Suggestion inconnue.'), flags: 64 });
      if (kind === 'vote') {
        if (s.status !== 'open' && s.status !== 'considering') return i.reply({ content: '—', flags: 64 });
        const old = db.get('SELECT vote FROM suggestion_votes WHERE suggestion_id = ? AND user_id = ?', s.id, i.user.id);
        if (old?.vote === arg) db.run('DELETE FROM suggestion_votes WHERE suggestion_id = ? AND user_id = ?', s.id, i.user.id);
        else db.run('INSERT INTO suggestion_votes (suggestion_id, user_id, vote) VALUES (?, ?, ?) ON CONFLICT(suggestion_id, user_id) DO UPDATE SET vote = excluded.vote', s.id, i.user.id, arg);
        return i.update(render(s, cfg, await client.users.fetch(s.user_id).catch(() => null)));
      }
      if (!isStaff(i.member, cfg)) return i.reply({ content: T('Staff only.', 'Réservé au personnel.'), flags: 64 });
      if (kind === 'review') {
        return i.reply(v2.msg(v2.card({ parts: [v2.text(`### #${s.id}\n${s.text.slice(0, 300)}`), v2.row(
          v2.button(`suggestions:ok:${s.id}`, T('Approve', 'Approuver'), 'success', '✅'), v2.button(`suggestions:no:${s.id}`, T('Deny', 'Refuser'), 'danger', '❌'), v2.button(`suggestions:think:${s.id}`, T('Consider', 'À l\'étude'), 'secondary', '🤔'))] }), { ephemeral: true }));
      }
      if (['ok', 'no', 'think'].includes(kind)) {
        return i.showModal(new ModalBuilder().setCustomId(`suggestions:answer:${s.id}:${kind}`).setTitle(`#${s.id}`).addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('reason').setLabel(T('Answer (optional)', 'Réponse (optionnel)')).setStyle(TextInputStyle.Paragraph).setMaxLength(300).setRequired(false))));
      }
      if (kind === 'answer') {
        await i.deferReply({ flags: 64 });
        await decide(i, cfg, s, { ok: 'approved', no: 'denied', think: 'considering' }[arg], i.fields.getTextInputValue('reason').trim());
        return i.editReply({ content: `✅ #${s.id}` });
      }
    },
  };
};
