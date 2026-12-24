export default ({ z, discord, client, db, tr, fill, v2 }) => {
  if (!v2) throw new Error('needs a newer GuildOP (Components V2 support). Update GuildOP first.');
  const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, StringSelectMenuBuilder, UserSelectMenuBuilder, AttachmentBuilder, ChannelType, PermissionFlagsBits: P } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const now = () => Math.floor(Date.now() / 1000);
  const T = (en, fr) => tr({ en, fr });

  const PRIORITIES = [
    { key: 'low', emoji: '🟢', color: 0x23a559, name: { en: 'Low', fr: 'Basse' } },
    { key: 'normal', emoji: '🔵', color: 0x5865f2, name: { en: 'Normal', fr: 'Normale' } },
    { key: 'high', emoji: '🟠', color: 0xf0b232, name: { en: 'High', fr: 'Haute' } },
    { key: 'urgent', emoji: '🔴', color: 0xf23f43, name: { en: 'Urgent', fr: 'Urgente' } },
  ];
  const prio = (key) => PRIORITIES.find((p) => p.key === key) ?? PRIORITIES[1];
  const emo = (s) => (s && (/^<a?:\w+:\d+>$/.test(s) || /[^\x00-\x7f]/.test(s)) ? s : undefined);
  const lines = (s) => String(s ?? '').split('\n').map((l) => l.trim()).filter(Boolean);

  const typeSchema = z.object({
    key: z.string().regex(/^[a-z0-9]{2,12}$/),
    label: z.string().trim().min(1).max(80),
    emoji: z.string().max(40).default(''),
    description: z.string().max(100).default(''),
    category: snowflake.nullable().default(null),
    staffRoles: z.array(snowflake).max(10).default([]),
    questions: z.string().max(600).default(''),
  });

  // ---- helpers -------------------------------------------------------------
  const defaultType = (cfg) => ({ key: 'main', label: cfg.buttonLabel, emoji: cfg.buttonEmoji, description: '', category: null, staffRoles: [], questions: '' });
  const typesOf = (cfg) => (cfg.types.length ? cfg.types : [defaultType(cfg)]);
  const typeOf = (cfg, key) => typesOf(cfg).find((t) => t.key === key) ?? typesOf(cfg)[0];
  const staffRolesOf = (cfg, type) => [...new Set([...cfg.staffRoles, ...(type?.staffRoles ?? [])])];
  const isStaff = (member, cfg, type) => member.permissions.has(P.ManageChannels) || staffRolesOf(cfg, type).some((r) => member.roles.cache.has(r));
  const ticketOf = (channelId) => db.get('SELECT * FROM tickets WHERE channel_id = ?', channelId);
  const guildVars = (t, guild) => ({ user: `<@${t.user_id}>`, number: String(t.number).padStart(4, '0'), type: t.type_label || '', server: guild.name });
  const nameOf = (cfg, user, member, number) => {
    const raw = fill(cfg.nameTemplate, { number: String(number).padStart(4, '0'), username: user.username, nickname: member?.displayName ?? user.username })
      .toLowerCase().replace(/\s+/g, '-').replace(/[#@:`'"*~|<>]/g, '').replace(/-{2,}/g, '-').slice(0, 100);
    return raw || `ticket-${number}`;
  };
  const reply = (i, text, extra = {}) => i.reply({ content: text, flags: 64, ...extra });

  // ---- messages --------------------------------------------------------------
  function panelMessage(cfg, guild) {
    const types = typesOf(cfg);
    const head = `## ${cfg.panelTitle}\n${cfg.panelText}`;
    const icon = cfg.showServerIcon && guild.iconURL() ? v2.section(head, v2.thumb(guild.iconURL({ size: 256 }))) : v2.text(head);
    let controls;
    if (cfg.panelMode === 'select' && types.length > 1) {
      const menu = new StringSelectMenuBuilder().setCustomId('tickets:pick').setPlaceholder(cfg.buttonLabel).addOptions(types.slice(0, 25).map((t) => {
        const o = { label: t.label.slice(0, 100), value: t.key };
        if (t.description) o.description = t.description.slice(0, 100);
        if (emo(t.emoji)) o.emoji = emo(t.emoji);
        return o;
      }));
      controls = [new ActionRowBuilder().addComponents(menu)];
    } else {
      const btns = types.slice(0, 10).map((t) => v2.button(`tickets:open:${t.key}`, types.length === 1 ? cfg.buttonLabel : t.label, cfg.buttonStyle, types.length === 1 ? emo(cfg.buttonEmoji) : emo(t.emoji)));
      controls = [v2.row(btns.slice(0, 5)), btns.length > 5 ? v2.row(btns.slice(5)) : null];
    }
    const typeList = types.length > 1 && cfg.panelMode !== 'select' && cfg.listTypes
      ? v2.text(types.map((t) => `${emo(t.emoji) ?? '•'} **${t.label}**${t.description ? ` — ${t.description}` : ''}`).join('\n')) : null;
    const parts = [cfg.panelImage ? v2.gallery(cfg.panelImage) : null, icon, typeList, v2.sep(), ...controls, cfg.panelFooter ? v2.text(`-# ${cfg.panelFooter}`) : null];
    return v2.msg(v2.card({ color: v2.hex(cfg.panelColor), parts }));
  }

  function ticketMessage(t, cfg, guild) {
    const type = typeOf(cfg, t.type);
    const p = prio(t.priority);
    const closed = !!t.closed;
    const answers = JSON.parse(t.answers || '[]');
    const head = `## 🎫 ${T('Ticket', 'Ticket')} #${String(t.number).padStart(4, '0')}${t.type_label ? ` · ${t.type_label}` : ''}`;
    const meta = [
      `**${T('Opened by', 'Ouvert par')}** <@${t.user_id}> · <t:${t.created_at}:R>`,
      cfg.priority ? `**${T('Priority', 'Priorité')}** ${p.emoji} ${T(p.name.en, p.name.fr)}` : null,
      cfg.claim ? `**${T('Handled by', 'Pris en charge par')}** ${t.claimed_by ? `<@${t.claimed_by}>` : T('nobody yet', 'personne pour le moment')}` : null,
      closed ? `**${T('Status', 'Statut')}** 🔒 ${T('Closed', 'Fermé')}` : null,
    ].filter(Boolean).join('\n');
    const welcome = fill(cfg.welcomeText, guildVars(t, guild));
    const qa = answers.length ? [v2.sep(), v2.text(answers.map((a) => `**${a.q}**\n${a.a || '—'}`).join('\n\n').slice(0, 3500))] : [];
    const buttons = closed
      ? [v2.button('tickets:reopen', T('Reopen', 'Rouvrir'), 'success', '🔓'), v2.button('tickets:delete', T('Delete channel', 'Supprimer le salon'), 'danger', '🗑️')]
      : [
        cfg.claim ? v2.button('tickets:claim', t.claimed_by ? T('Release', 'Relâcher') : T('Claim', 'Prendre en charge'), t.claimed_by ? 'secondary' : 'success', '🙋') : null,
        cfg.priority ? v2.button('tickets:prio', T('Priority', 'Priorité'), 'secondary', p.emoji) : null,
        v2.button('tickets:close', T('Close', 'Fermer'), 'danger', '🔒'),
      ];
    const add = closed ? null : new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId('tickets:add').setPlaceholder(T('Add a member to this ticket', 'Ajouter un membre à ce ticket')).setMinValues(1).setMaxValues(5));
    return v2.msg([
      v2.card({ color: closed ? 0x80848e : p.color, parts: [head, meta, v2.sep(), welcome, ...qa, v2.sep(), v2.row(buttons), add].map((x) => (typeof x === 'string' ? v2.text(x) : x)) }),
    ], { users: [t.user_id], roles: staffRolesOf(cfg, type) });
  }

  // ---- open ------------------------------------------------------------------
  async function start(i, cfg, key) {
    const type = typeOf(cfg, key);
    if (cfg.blockedRoles.some((r) => i.member.roles.cache.has(r))) return reply(i, T('You cannot open tickets here.', "Tu ne peux pas ouvrir de tickets ici."));
    const mine = db.all('SELECT channel_id FROM tickets WHERE guild_id = ? AND user_id = ? AND closed = 0', i.guildId, i.user.id).filter((r) => i.guild.channels.cache.has(r.channel_id));
    if (mine.length >= cfg.maxOpen) return reply(i, T(`You already have ${mine.length} open: ${mine.map((m) => `<#${m.channel_id}>`).join(' ')}`, `Tu as déjà ${mine.length} ticket(s) ouvert(s) : ${mine.map((m) => `<#${m.channel_id}>`).join(' ')}`));
    const last = db.get('SELECT MAX(created_at) AS at FROM tickets WHERE guild_id = ? AND user_id = ?', i.guildId, i.user.id)?.at ?? 0;
    if (cfg.cooldown && now() - last < cfg.cooldown) return reply(i, T(`Wait ${cfg.cooldown - (now() - last)}s before opening another ticket.`, `Attends ${cfg.cooldown - (now() - last)} s avant d'ouvrir un autre ticket.`));
    const qs = lines(type.questions).slice(0, 5);
    if (!qs.length) return create(i, cfg, type, []);
    const modal = new ModalBuilder().setCustomId(`tickets:modal:${type.key}`).setTitle(type.label.slice(0, 45));
    qs.forEach((q, n) => modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId(`q${n}`).setLabel(q.slice(0, 45)).setStyle(q.length > 45 || /\?$/.test(q) ? TextInputStyle.Paragraph : TextInputStyle.Short).setMaxLength(1000).setRequired(true))));
    return i.showModal(modal);
  }

  async function create(i, cfg, type, answers) {
    await i.deferReply({ flags: 64 });
    const number = (db.get('SELECT MAX(number) AS n FROM tickets WHERE guild_id = ?', i.guildId)?.n ?? 0) + 1;
    const allow = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks];
    const roles = staffRolesOf(cfg, type);
    const overwrites = [
      { id: i.guildId, deny: [P.ViewChannel] },
      { id: i.user.id, allow },
      { id: client.user.id, allow: [...allow, P.ManageChannels, P.ManageMessages] },
      ...roles.map((id) => ({ id, allow })),
    ];
    const channel = await i.guild.channels.create({
      name: nameOf(cfg, i.user, i.member, number), type: ChannelType.GuildText, parent: type.category ?? cfg.category ?? undefined,
      topic: `${type.label} · ${i.user.tag} · #${number}`, permissionOverwrites: overwrites,
    });
    const qa = answers.map((a) => ({ q: a.q, a: a.a }));
    const id = Number(db.run(
      `INSERT INTO tickets (guild_id, channel_id, user_id, created_at, number, type, type_label, answers, last_activity, priority) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'normal')`,
      i.guildId, channel.id, i.user.id, now(), number, type.key, type.label, JSON.stringify(qa), now(),
    ).lastInsertRowid);
    const t = db.get('SELECT * FROM tickets WHERE id = ?', id);
    const ping = [`<@${i.user.id}>`, ...(cfg.pingStaff ? roles.map((r) => `<@&${r}>`) : [])].join(' ');
    const sent = await channel.send(ticketMessage(t, cfg, i.guild));
    db.run('UPDATE tickets SET message_id = ? WHERE id = ?', sent.id, id);
    const mention = await channel.send({ content: ping, allowedMentions: { users: [i.user.id], roles } });
    setTimeout(() => mention.delete().catch(() => {}), 3000);
    await i.editReply({ content: `✅ ${channel}` });
  }

  // ---- close -----------------------------------------------------------------
  async function transcript(channel) {
    const out = [];
    let before;
    for (let n = 0; n < 5; n++) {
      const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
      if (!batch?.size) break;
      out.push(...batch.values());
      before = batch.last().id;
    }
    return out.reverse().filter((m) => !m.author.bot || m.content || m.attachments.size)
      .map((m) => `[${new Date(m.createdTimestamp).toISOString().replace('T', ' ').slice(0, 19)}] ${m.author.tag}: ${m.content}${m.attachments.size ? ` ${[...m.attachments.values()].map((a) => a.url).join(' ')}` : ''}`).join('\n') || '(empty)';
  }

  async function closeTicket(guild, channel, t, cfg, by, reason) {
    const mins = Math.max(1, Math.round((now() - t.created_at) / 60));
    const file = cfg.logChannel || cfg.dmTranscript ? new AttachmentBuilder(Buffer.from(await transcript(channel), 'utf8'), { name: `ticket-${String(t.number).padStart(4, '0')}.txt` }) : null;
    const summary = [
      `## 🔒 ${T('Ticket closed', 'Ticket fermé')} · #${String(t.number).padStart(4, '0')}${t.type_label ? ` · ${t.type_label}` : ''}`,
      `**${T('Opened by', 'Ouvert par')}** <@${t.user_id}>`,
      t.claimed_by ? `**${T('Handled by', 'Pris en charge par')}** <@${t.claimed_by}>` : null,
      `**${T('Closed by', 'Fermé par')}** ${by ? `<@${by}>` : T('automatically (inactivity)', 'automatiquement (inactivité)')}`,
      `**${T('Duration', 'Durée')}** ${mins >= 120 ? `${Math.round(mins / 60)} h` : `${mins} min`}`,
      reason ? `**${T('Reason', 'Raison')}** ${reason}` : null,
    ].filter(Boolean).join('\n');
    const log = cfg.logChannel && guild.channels.cache.get(cfg.logChannel);
    if (log?.isTextBased()) {
      await log.send(v2.msg(v2.card({ color: 0x80848e, parts: [v2.text(summary)] }))).catch(() => {});
      if (file) await log.send({ files: [file] }).catch(() => {});
    }
    if (cfg.dmTranscript && file) {
      const user = await client.users.fetch(t.user_id).catch(() => null);
      await user?.send({ ...v2.msg(v2.card({ color: 0x80848e, parts: [v2.text(summary), v2.text(`-# ${guild.name}`)] })) }).then(() => user.send({ files: [file] })).catch(() => {});
    }
    db.run('UPDATE tickets SET closed = 1, closed_at = ?, closed_by = ?, close_reason = ? WHERE id = ?', now(), by, reason ?? null, t.id);
    if (cfg.closeMode === 'lock' && by) {
      await channel.permissionOverwrites.edit(t.user_id, { SendMessages: false }).catch(() => {});
      const fresh = ticketOf(channel.id);
      await channel.messages.fetch(t.message_id).then((m) => m.edit(ticketMessage(fresh, cfg, guild))).catch(() => {});
      await channel.send(v2.msg(v2.card({ color: 0x80848e, parts: [v2.text(`🔒 ${T('Ticket closed.', 'Ticket fermé.')}${reason ? `\n> ${reason}` : ''}`)] })));
    } else {
      await channel.send(v2.msg(v2.card({ color: 0xf23f43, parts: [v2.text(`🔒 ${T('Closing this ticket in 5 seconds.', 'Fermeture du ticket dans 5 secondes.')}${reason ? `\n> ${reason}` : ''}`)] })));
      setTimeout(() => channel.delete().catch(() => {}), 5000);
    }
  }

  async function askClose(i, cfg, t) {
    const type = typeOf(cfg, t.type);
    const staff = isStaff(i.member, cfg, type);
    if (t.user_id !== i.user.id && !staff) return reply(i, T('Only the ticket owner or staff can close it.', 'Seul le créateur du ticket ou le personnel peut le fermer.'));
    if (t.user_id === i.user.id && !staff && !cfg.allowUserClose) return reply(i, T('Only staff can close tickets.', 'Seul le personnel peut fermer les tickets.'));
    if (cfg.closeReason) {
      return i.showModal(new ModalBuilder().setCustomId('tickets:closemodal').setTitle(T('Close ticket', 'Fermer le ticket')).addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('reason').setLabel(T('Reason (optional)', 'Raison (optionnel)')).setStyle(TextInputStyle.Paragraph).setMaxLength(500).setRequired(false))));
    }
    if (cfg.closeConfirm) {
      return i.reply({ ...v2.msg(v2.card({ color: 0xf23f43, parts: [v2.text(`### ${T('Close this ticket?', 'Fermer ce ticket ?')}`), v2.row(v2.button('tickets:closeyes', T('Yes, close', 'Oui, fermer'), 'danger'), v2.button('tickets:closeno', T('Cancel', 'Annuler'), 'secondary'))] }), { ephemeral: true }) });
    }
    await i.deferReply({ flags: 64 });
    await closeTicket(i.guild, i.channel, t, cfg, i.user.id, null);
    await i.deleteReply().catch(() => {});
  }

  // ---- interactions ------------------------------------------------------------
  async function interactions(i, { cfg, args }) {
    const [kind, arg] = args;
    if (kind === 'open') return start(i, cfg, arg);
    if (kind === 'pick') return start(i, cfg, i.values[0]);
    if (kind === 'modal') {
      const type = typeOf(cfg, arg);
      const qs = lines(type.questions).slice(0, 5);
      return create(i, cfg, type, qs.map((q, n) => ({ q, a: i.fields.getTextInputValue(`q${n}`) })));
    }
    const t = ticketOf(i.channelId);
    if (!t) return reply(i, T('This is not a ticket.', "Ceci n'est pas un ticket."));
    const type = typeOf(cfg, t.type);
    const staff = isStaff(i.member, cfg, type);
    const open = !t.closed;

    if (kind === 'close') return open ? askClose(i, cfg, t) : reply(i, T('Already closed.', 'Déjà fermé.'));
    if (kind === 'closemodal') {
      await i.deferReply({ flags: 64 });
      await closeTicket(i.guild, i.channel, t, cfg, i.user.id, i.fields.getTextInputValue('reason').trim() || null);
      return i.deleteReply().catch(() => {});
    }
    if (kind === 'closeyes') {
      await i.update(v2.msg(v2.card({ parts: [v2.text('…')] }), { ephemeral: true }));
      return closeTicket(i.guild, i.channel, t, cfg, i.user.id, null);
    }
    if (kind === 'closeno') return i.update(v2.msg(v2.card({ parts: [v2.text(T('Cancelled.', 'Annulé.'))] }), { ephemeral: true }));

    if (!staff) return reply(i, T('Staff only.', 'Réservé au personnel.'));
    if (kind === 'claim') {
      if (t.claimed_by && t.claimed_by !== i.user.id && !i.member.permissions.has(P.ManageChannels)) return reply(i, T(`Already handled by <@${t.claimed_by}>.`, `Déjà pris en charge par <@${t.claimed_by}>.`));
      db.run('UPDATE tickets SET claimed_by = ? WHERE id = ?', t.claimed_by ? null : i.user.id, t.id);
      return i.update(ticketMessage(ticketOf(t.channel_id), cfg, i.guild));
    }
    if (kind === 'prio') {
      const next = PRIORITIES[(PRIORITIES.findIndex((p) => p.key === t.priority) + 1) % PRIORITIES.length];
      db.run('UPDATE tickets SET priority = ? WHERE id = ?', next.key, t.id);
      return i.update(ticketMessage(ticketOf(t.channel_id), cfg, i.guild));
    }
    if (kind === 'add') {
      for (const id of i.values) await i.channel.permissionOverwrites.edit(id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true });
      return i.reply({ ...v2.msg(v2.card({ parts: [v2.text(T(`Added ${i.values.map((v) => `<@${v}>`).join(' ')} to the ticket.`, `${i.values.map((v) => `<@${v}>`).join(' ')} ajouté(s) au ticket.`))] }), { users: i.values }) });
    }
    if (kind === 'reopen') {
      db.run('UPDATE tickets SET closed = 0, closed_at = NULL, last_activity = ? WHERE id = ?', now(), t.id);
      await i.channel.permissionOverwrites.edit(t.user_id, { SendMessages: true }).catch(() => {});
      return i.update(ticketMessage(ticketOf(t.channel_id), cfg, i.guild));
    }
    if (kind === 'delete') {
      await reply(i, T('Deleting…', 'Suppression…'));
      return i.channel.delete().catch(() => {});
    }
  }

  // ---- module ------------------------------------------------------------------
  return {
    schema: z.object({
      panelTitle: z.string().max(100).default('Support'),
      panelText: z.string().max(1000).default('Need help? Press the button to open a private ticket with the staff.'),
      panelColor: z.string().regex(/^#[0-9a-f]{6}$/i).default('#5865f2'),
      panelImage: z.string().max(500).default(''),
      panelFooter: z.string().max(200).default(''),
      showServerIcon: z.boolean().default(true),
      panelMode: z.enum(['buttons', 'select']).default('buttons'),
      listTypes: z.boolean().default(true),
      buttonLabel: z.string().max(80).default('Open a ticket'),
      buttonEmoji: z.string().max(40).default('🎫'),
      buttonStyle: z.enum(['primary', 'secondary', 'success', 'danger']).default('primary'),
      types: z.array(typeSchema).max(10).default([]),
      category: snowflake.nullable().default(null),
      staffRoles: z.array(snowflake).max(10).default([]),
      pingStaff: z.boolean().default(true),
      blockedRoles: z.array(snowflake).max(10).default([]),
      maxOpen: z.number().int().min(1).max(10).default(1),
      cooldown: z.number().int().min(0).max(3600).default(0),
      nameTemplate: z.string().trim().min(1).max(90).default('ticket-{number}'),
      welcomeText: z.string().max(1500).default('Hi {user}, describe what you need. A staff member will answer here.'),
      claim: z.boolean().default(true),
      priority: z.boolean().default(true),
      allowUserClose: z.boolean().default(true),
      closeConfirm: z.boolean().default(true),
      closeReason: z.boolean().default(false),
      closeMode: z.enum(['delete', 'lock']).default('delete'),
      logChannel: snowflake.nullable().default(null),
      dmTranscript: z.boolean().default(false),
      autoCloseHours: z.number().int().min(0).max(720).default(0),
    }),
    fields: [
      { type: 'group', label: { en: 'Panel (the message members click)', fr: 'Panneau (le message sur lequel on clique)' } },
      { key: 'panelTitle', type: 'text', label: { en: 'Title', fr: 'Titre' } },
      { key: 'panelText', type: 'textarea', label: { en: 'Text', fr: 'Texte' } },
      { key: 'panelColor', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
      { key: 'panelImage', type: 'text', label: { en: 'Banner image URL (optional)', fr: "URL d'une bannière (optionnel)" } },
      { key: 'panelFooter', type: 'text', label: { en: 'Small text at the bottom (optional)', fr: 'Petit texte en bas (optionnel)' } },
      { key: 'showServerIcon', type: 'bool', label: { en: "Show the server icon beside the title", fr: "Afficher l'icône du serveur à côté du titre" } },
      { key: 'buttonLabel', type: 'text', label: { en: 'Button text', fr: 'Texte du bouton' } },
      { key: 'buttonEmoji', type: 'text', label: { en: 'Button emoji', fr: 'Émoji du bouton' } },
      { key: 'buttonStyle', type: 'select', label: { en: 'Button color', fr: 'Couleur du bouton' }, options: [
        { value: 'primary', label: { en: 'Blue', fr: 'Bleu' } }, { value: 'success', label: { en: 'Green', fr: 'Vert' } },
        { value: 'secondary', label: { en: 'Grey', fr: 'Gris' } }, { value: 'danger', label: { en: 'Red', fr: 'Rouge' } }] },

      { type: 'group', label: { en: 'Ticket types', fr: 'Types de ticket' }, help: { en: 'Leave empty for a single button. With several types each one can have its own category, staff and questions.', fr: 'Laisse vide pour un seul bouton. Avec plusieurs types, chacun peut avoir sa catégorie, son personnel et ses questions.' } },
      { key: 'panelMode', type: 'select', label: { en: 'Several types are shown as', fr: 'Plusieurs types sont affichés en' }, options: [
        { value: 'buttons', label: { en: 'Buttons', fr: 'Boutons' } }, { value: 'select', label: { en: 'A dropdown menu', fr: 'Menu déroulant' } }] },
      { key: 'listTypes', type: 'bool', label: { en: 'List the types with their description on the panel', fr: 'Lister les types et leur description sur le panneau' } },
      { key: 'types', type: 'list', idKey: 'key', max: 10, addLabel: { en: 'Add a type', fr: 'Ajouter un type' }, itemLabel: 'label',
        blank: { label: 'New type', emoji: '', description: '', category: null, staffRoles: [], questions: '' },
        fields: [
          { key: 'label', type: 'text', label: { en: 'Name', fr: 'Nom' } },
          { key: 'emoji', type: 'text', label: { en: 'Emoji', fr: 'Émoji' } },
          { key: 'description', type: 'text', label: { en: 'Short description', fr: 'Courte description' } },
          { key: 'category', type: 'category', label: { en: 'Category for these tickets (empty = default)', fr: 'Catégorie de ces tickets (vide = par défaut)' } },
          { key: 'staffRoles', type: 'roles', label: { en: 'Extra staff roles for this type', fr: 'Rôles du personnel en plus pour ce type' } },
          { key: 'questions', type: 'textarea', label: { en: 'Questions asked before opening (one per line, up to 5)', fr: "Questions posées avant l'ouverture (une par ligne, 5 max)" } },
        ] },

      { type: 'group', label: { en: 'Tickets', fr: 'Tickets' } },
      { key: 'category', type: 'category', label: { en: 'Category for new tickets', fr: 'Catégorie des nouveaux tickets' } },
      { key: 'staffRoles', type: 'roles', label: { en: 'Staff roles that see every ticket', fr: 'Rôles du personnel qui voient tous les tickets' } },
      { key: 'pingStaff', type: 'bool', label: { en: 'Ping the staff when a ticket opens', fr: "Mentionner le personnel à l'ouverture" } },
      { key: 'welcomeText', type: 'textarea', label: { en: 'Message inside the ticket', fr: 'Message dans le ticket' }, help: { en: 'Variables: {user} {number} {type} {server}', fr: 'Variables : {user} {number} {type} {server}' } },
      { key: 'nameTemplate', type: 'text', label: { en: 'Channel name', fr: 'Nom du salon' }, help: { en: 'Variables: {number} {username} {nickname}', fr: 'Variables : {number} {username} {nickname}' } },
      { key: 'maxOpen', type: 'number', label: { en: 'Open tickets per member', fr: 'Tickets ouverts par membre' } },
      { key: 'cooldown', type: 'number', label: { en: 'Seconds to wait between two tickets (0 = none)', fr: 'Secondes entre deux tickets (0 = aucune)' } },
      { key: 'blockedRoles', type: 'roles', label: { en: 'Roles that cannot open tickets', fr: 'Rôles qui ne peuvent pas ouvrir de tickets' } },
      { key: 'claim', type: 'bool', label: { en: 'Staff can claim tickets', fr: 'Le personnel peut prendre un ticket en charge' } },
      { key: 'priority', type: 'bool', label: { en: 'Staff can set a priority (changes the card color)', fr: 'Le personnel peut définir une priorité (change la couleur)' } },

      { type: 'group', label: { en: 'Closing and logs', fr: 'Fermeture et journaux' } },
      { key: 'allowUserClose', type: 'bool', label: { en: 'The member can close their own ticket', fr: 'Le membre peut fermer son propre ticket' } },
      { key: 'closeConfirm', type: 'bool', label: { en: 'Ask to confirm before closing', fr: 'Demander une confirmation avant de fermer' } },
      { key: 'closeReason', type: 'bool', label: { en: 'Ask for a reason when closing', fr: 'Demander une raison à la fermeture' } },
      { key: 'closeMode', type: 'select', label: { en: 'When closed', fr: 'À la fermeture' }, options: [
        { value: 'delete', label: { en: 'Delete the channel', fr: 'Supprimer le salon' } }, { value: 'lock', label: { en: 'Lock it (staff can reopen or delete)', fr: 'Le verrouiller (le personnel peut rouvrir ou supprimer)' } }] },
      { key: 'logChannel', type: 'channel', label: { en: 'Log channel (summary and transcript file)', fr: 'Salon de journal (résumé et fichier de transcription)' }, help: { en: 'Needs MESSAGE_CONTENT=1 to include what was written.', fr: 'Nécessite MESSAGE_CONTENT=1 pour inclure les messages.' } },
      { key: 'dmTranscript', type: 'bool', label: { en: 'Send the transcript to the member by DM', fr: 'Envoyer la transcription au membre en privé' } },
      { key: 'autoCloseHours', type: 'number', label: { en: 'Close after this many hours without a message (0 = never)', fr: "Fermer après ce nombre d'heures sans message (0 = jamais)" } },
    ],
    actions: [{
      key: 'panel',
      channel: true,
      label: { en: 'Post the ticket panel', fr: 'Publier le panneau de tickets' },
      help: { en: 'Save first. Posting again in the same channel updates the existing message.', fr: 'Enregistre d\'abord. Publier de nouveau dans le même salon met à jour le message existant.' },
      run: async ({ cfg, guild, publish }) => { await publish(panelMessage(cfg, guild)); },
    }],
    userData: [{ table: 'tickets', column: 'user_id', hide: ['claimed_by', 'closed_by'], label: { en: 'Your tickets and the answers you gave when opening them', fr: "Tes tickets et les réponses données à l'ouverture" } }],
    tables: ['tickets'],
    migrations: [
      'CREATE TABLE tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, user_id TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);',
      `ALTER TABLE tickets ADD COLUMN number INTEGER NOT NULL DEFAULT 0;
       ALTER TABLE tickets ADD COLUMN type TEXT NOT NULL DEFAULT 'main';
       ALTER TABLE tickets ADD COLUMN type_label TEXT NOT NULL DEFAULT '';
       ALTER TABLE tickets ADD COLUMN answers TEXT NOT NULL DEFAULT '[]';
       ALTER TABLE tickets ADD COLUMN message_id TEXT;
       ALTER TABLE tickets ADD COLUMN claimed_by TEXT;
       ALTER TABLE tickets ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal';
       ALTER TABLE tickets ADD COLUMN last_activity INTEGER NOT NULL DEFAULT 0;
       ALTER TABLE tickets ADD COLUMN closed_at INTEGER;
       ALTER TABLE tickets ADD COLUMN closed_by TEXT;
       ALTER TABLE tickets ADD COLUMN close_reason TEXT;
       CREATE INDEX tickets_channel ON tickets(channel_id);`,
    ],
    events: {
      messageCreate({ }, message) {
        if (!message.author.bot) db.run('UPDATE tickets SET last_activity = ? WHERE channel_id = ? AND closed = 0', now(), message.channelId);
      },
      channelDelete({ }, channel) {
        db.run('UPDATE tickets SET closed = 1, closed_at = ? WHERE channel_id = ? AND closed = 0', now(), channel.id);
      },
    },
    jobs: [{
      every: 10 * 60_000,
      async run({ cfg, guildId }) {
        if (!cfg.autoCloseHours) return;
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return;
        const stale = db.all('SELECT * FROM tickets WHERE guild_id = ? AND closed = 0 AND last_activity < ?', guildId, now() - cfg.autoCloseHours * 3600);
        for (const t of stale) {
          const channel = guild.channels.cache.get(t.channel_id);
          if (!channel) { db.run('UPDATE tickets SET closed = 1 WHERE id = ?', t.id); continue; }
          await closeTicket(guild, channel, t, { ...cfg, closeMode: 'delete' }, null, T('No activity.', 'Aucune activité.'));
        }
      },
    }],
    interactions,
  };
};
