export default ({ z, discord, client, db, tr, fill, v2, config, can = [], logChannel, shared = (f) => f }) => {
  if (!v2) throw new Error('needs a newer GuildOP (Components V2 support). Update GuildOP first.');
  const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, SlashCommandBuilder, StringSelectMenuBuilder, UserSelectMenuBuilder, AttachmentBuilder, ChannelType, PermissionFlagsBits: P } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const now = () => Math.floor(Date.now() / 1000);
  const opening = new Set(); // "guild:member" while their channel is being made, so a double click makes one ticket
  const numbers = new Map(); // guild -> last number given, even if its channel does not exist yet
  const openOf = (guild, userId) => db.all('SELECT channel_id FROM tickets WHERE guild_id = ? AND user_id = ? AND closed = 0', guild.id, userId).filter((r) => guild.channels.cache.has(r.channel_id));
  const T = (en, fr) => tr({ en, fr });

  const PRIORITIES = [
    { key: 'low', emoji: '🟢', color: 0x23a559, name: { en: 'Low', fr: 'Basse' } },
    { key: 'normal', emoji: '🔵', color: 0x5865f2, name: { en: 'Normal', fr: 'Normale' } },
    { key: 'high', emoji: '🟠', color: 0xf0b232, name: { en: 'High', fr: 'Haute' } },
    { key: 'urgent', emoji: '🔴', color: 0xf23f43, name: { en: 'Urgent', fr: 'Urgente' } },
  ];
  const prio = (key) => PRIORITIES.find((p) => p.key === key) ?? PRIORITIES[1];
  const emo = (s) => (s && (/^<a?:\w+:\d+>$/.test(s) || /[^\x00-\x7f]/.test(s)) ? s : undefined);

  // ---- Questions -------------------------------------------------------------
  // Older settings kept them as text, one per line: "*" = required, ">" = long answer.
  const KINDS = ['short', 'long', 'choice', 'choices', 'list', 'yesno', 'file', 'user'];
  const question = z.object({
    key: z.string().regex(/^[a-z0-9]{2,12}$/), label: z.string().trim().min(1).max(45), help: z.string().trim().max(100).default(''),
    type: z.enum(KINDS).default('short'), options: z.string().max(1500).default(''), required: z.boolean().default(true),
  });
  const fromText = (text) => text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 5).map((l, n) => {
    const label = l.replace(/^[*>]+\s*/, '') || '…';
    return { key: `q${n}`, label: label.slice(0, 45), help: '', type: (l.length > 45 || /\?$/.test(l)) ? 'long' : 'short', options: '', required: true };
  });
  const questionsSchema = z.preprocess((v) => (typeof v === 'string' ? fromText(v) : v), z.array(question).max(5).default([]));
  const questionsField = { key: 'questions', type: 'list', idKey: 'key', itemLabel: 'label', max: 5, label: { en: 'Questions', fr: 'Questions' }, help: { en: 'Discord allows 5 at most.', fr: 'Discord en permet 5 au maximum.' }, addLabel: { en: 'Add a question', fr: 'Ajouter une question' },
    blank: { label: '', help: '', type: 'short', options: '', required: true },
    fields: [
      { key: 'label', type: 'text', label: { en: 'Question', fr: 'Question' } },
      { key: 'type', type: 'select', label: { en: 'Kind of answer', fr: 'Genre de réponse' }, options: [
        { value: 'short', label: { en: 'Short text', fr: 'Texte court' } }, { value: 'long', label: { en: 'Long text', fr: 'Texte long' } }, { value: 'choice', label: { en: 'One choice', fr: 'Un seul choix' } }, { value: 'choices', label: { en: 'Several choices', fr: 'Plusieurs choix' } },
        { value: 'list', label: { en: 'Dropdown menu', fr: 'Menu déroulant' } }, { value: 'yesno', label: { en: 'A box to check', fr: 'Une case à cocher' } }, { value: 'user', label: { en: 'A member', fr: 'Un membre' } }, { value: 'file', label: { en: 'Files or pictures', fr: 'Fichiers ou images' } }] },
      { key: 'options', type: 'textarea', label: { en: 'Choices, one per line', fr: 'Choix, un par ligne' }, help: { en: 'For choices (2 to 10) and menus (up to 25).', fr: 'Pour les choix (2 à 10) et les menus (25 au maximum).' } },
      { key: 'help', type: 'text', label: { en: 'Small help under the question (optional)', fr: 'Petite aide sous la question (optionnel)' } },
      { key: 'required', type: 'bool', label: { en: 'Must be answered', fr: 'Réponse obligatoire' } },
    ] };
  // A question whose choices are not written yet becomes a text, so the form always opens.
  const ready = (q) => {
    const options = [...new Set(q.options.split('\n').map((o) => o.trim().slice(0, 100)).filter(Boolean))];
    const needs = { choice: 2, choices: 1, list: 1 }[q.type];
    const type = needs && options.length < needs ? 'short' : q.type === 'choice' && options.length > 10 ? 'list' : q.type;
    return { ...q, type, options };
  };
  const ask = (id, title, list) => {
    if (v2.form) return v2.form(id, title, list.map(ready).map((q) => ({ id: q.key, label: q.label, help: q.help, type: q.type, options: q.options, required: q.required, files: 5, max: q.type === 'long' ? 1000 : 200 })));
    // GuildOP 1.8 only knows text.
    return new ModalBuilder().setCustomId(id).setTitle(title.slice(0, 45)).addComponents(list.map((q) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(q.key).setLabel(q.label).setStyle(q.type === 'long' ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(q.required).setMaxLength(q.type === 'long' ? 1000 : 200))));
  };
  // The answers as text to keep, and the files, whose links die after a while: they are posted again.
  const readAnswers = shared((i, list) => {
    const got = v2.answers ? v2.answers(i) : Object.fromEntries([...i.fields.fields].map(([k, f]) => [k, f.value ?? '']));
    const files = [];
    const answers = list.map(ready).map((q) => {
      const a = got[q.key];
      if (q.type === 'file') { files.push(...(a || [])); return { q: q.label, a: (a || []).map((f) => `📎 ${f.name}`).join('\n') }; }
      return { q: q.label, a: q.type === 'yesno' ? (a ? `✅ ${T('Yes', 'Oui')}` : T('No', 'Non')) : q.type === 'user' && a ? `<@${a}>` : Array.isArray(a) ? a.join(', ') : String(a ?? '') };
    });
    return { answers, files: files.map((f) => ({ attachment: f.url, name: f.name })) };
  });

  const typeSchema = z.object({
    key: z.string().regex(/^[a-z0-9]{2,12}$/),
    label: z.string().trim().min(1).max(80),
    emoji: z.string().max(40).default(''),
    description: z.string().max(100).default(''),
    category: snowflake.nullable().default(null),
    staffRoles: z.array(snowflake).max(10).default([]),
    questions: questionsSchema,
  });

  const web = can.includes('desk');
  const pageOf = (t) => `${config.publicUrl}/t/tickets/${t.id}`;

  // ---- helpers -------------------------------------------------------------
  const defaultType = (cfg) => ({ key: 'main', label: cfg.buttonLabel, emoji: cfg.buttonEmoji, description: '', category: null, staffRoles: [], questions: [] });
  const typesOf = (cfg) => (cfg.types.length ? cfg.types : [defaultType(cfg)]);
  const typeOf = (cfg, key) => typesOf(cfg).find((t) => t.key === key) ?? typesOf(cfg)[0];
  const staffRolesOf = (cfg, type) => [...new Set([...cfg.staffRoles, ...(type?.staffRoles ?? [])])];
  const isStaff = (member, cfg, type) => member.permissions.has(P.ManageChannels) || staffRolesOf(cfg, type).some((r) => member.roles.cache.has(r));
  const byId = (id) => db.get('SELECT * FROM tickets WHERE id = ?', id);
  const numberOf = (t) => `#${String(t.number).padStart(4, '0')}`;
  const ticketOf = (channelId) => db.get('SELECT * FROM tickets WHERE channel_id = ?', channelId);
  const guildVars = (t, guild) => ({ user: `<@${t.user_id}>`, number: String(t.number).padStart(4, '0'), type: t.type_label || '', server: guild.name });
  const nameOf = (cfg, user, member, number) => {
    const raw = fill(cfg.nameTemplate, { number: String(number).padStart(4, '0'), username: user.username, nickname: member?.displayName ?? user.username })
      .toLowerCase().replace(/\s+/g, '-').replace(/[#@:`'"*~|<>]/g, '').replace(/-{2,}/g, '-').slice(0, 100);
    return raw || `ticket-${number}`;
  };
  const reply = (i, text, extra = {}) => i.reply({ content: text, flags: 64, ...extra });

  // Private threads live under the chosen channel, or under the panel: with /ticket, "here" could be anywhere.
  function homeOf(guild, cfg, from) {
    const panel = db.get("SELECT channel_id FROM module_posts WHERE guild_id = ? AND module = 'tickets' AND key = 'panel'", guild.id)?.channel_id;
    const here = from?.isThread() ? from.parent : from;
    return [cfg.threadChannel, panel].map((id) => guild.channels.cache.get(id)).find((c) => c?.threads) ?? here;
  }

  // ---- messages --------------------------------------------------------------
  function panelMessage(cfg, guild) {
    const types = typesOf(cfg);
    const head = `## ${cfg.panelTitle}\n${cfg.panelText}`;
    const icon = cfg.showServerIcon && guild.iconURL() ? v2.section(head, v2.thumb(guild.iconURL({ size: 256 }), T('Server icon', 'Icône du serveur'))) : v2.text(head);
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

  const ticketMessage = shared((t, cfg, guild) => {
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
        web && t.id ? v2.button(pageOf(t), T('On the site', 'Sur le site')) : null,
      ];
    const add = closed ? null : new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId('tickets:add').setPlaceholder(T('Add a member to this ticket', 'Ajouter un membre à ce ticket')).setMinValues(1).setMaxValues(5));
    return v2.msg([
      v2.card({ color: closed ? 0x80848e : p.color, parts: [head, meta, v2.sep(), welcome, ...qa, v2.sep(), v2.row(buttons), add].map((x) => (typeof x === 'string' ? v2.text(x) : x)) }),
    ], { users: [t.user_id], roles: staffRolesOf(cfg, type) });
  });

  // ---- open ------------------------------------------------------------------
  async function start(i, cfg, key) {
    const type = typeOf(cfg, key);
    if (cfg.blockedRoles.some((r) => i.member.roles.cache.has(r))) return reply(i, T('You cannot open tickets here.', "Tu ne peux pas ouvrir de tickets ici."));
    const mine = openOf(i.guild, i.user.id);
    if (mine.length >= cfg.maxOpen) return reply(i, fill(T('You already have {n} open: {x}', 'Tu as déjà {n} ticket(s) ouvert(s) : {x}'), { n: mine.length, x: mine.map((m) => `<#${m.channel_id}>`).join(' ') }));
    const last = db.get('SELECT MAX(created_at) AS at FROM tickets WHERE guild_id = ? AND user_id = ?', i.guildId, i.user.id)?.at ?? 0;
    if (cfg.cooldown && now() - last < cfg.cooldown) return reply(i, fill(T('Wait {last}s before opening another ticket.', "Attends {last} s avant d'ouvrir un autre ticket."), { last: cfg.cooldown - (now() - last) }));
    if (!type.questions.length) return create(i, cfg, type, { answers: [], files: [] });
    return i.showModal(ask(`tickets:modal:${type.key}`, type.label, type.questions));
  }

  async function create(i, cfg, type, input) {
    const key = `${i.guildId}:${i.user.id}`;
    if (opening.has(key) || openOf(i.guild, i.user.id).length >= cfg.maxOpen) return reply(i, T('Your ticket is already open.', 'Ton ticket est déjà ouvert.'));
    opening.add(key);
    try { await make(i, cfg, type, input); } finally { opening.delete(key); }
  }

  async function make(i, cfg, type, { answers, files }) {
    const number = Math.max(db.get('SELECT MAX(number) AS n FROM tickets WHERE guild_id = ?', i.guildId)?.n ?? 0, numbers.get(i.guildId) ?? 0) + 1;
    numbers.set(i.guildId, number);
    await i.deferReply({ flags: 64 });
    const channel = await makeRoom(i.guild, cfg, type, { user: i.user, member: i.member, number, from: i.channel });
    const id = Number(db.run(
      `INSERT INTO tickets (guild_id, channel_id, user_id, created_at, number, type, type_label, answers, last_activity, priority) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'normal')`,
      i.guildId, channel.id, i.user.id, now(), number, type.key, type.label, JSON.stringify(answers), now(),
    ).lastInsertRowid);
    await welcome(channel, cfg, id);
    if (files.length) await channel.send({ content: '📎', files }).catch(() => {});
    await i.editReply({ content: `✅ ${channel}` });
  }

  const allowed = (guild, cfg, type) => staffRolesOf(cfg, type).filter((r) => guild.roles.cache.has(r)); // Discord refuses a deleted role
  const TALK = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks];

  // The private channel or thread of a ticket, new or restored.
  async function makeRoom(guild, cfg, type, { user, member, number, from }) {
    const overwrites = [
      { id: guild.id, deny: [P.ViewChannel] },
      { id: user.id, type: 1, allow: TALK },
      { id: client.user.id, allow: [...TALK, P.ManageChannels, P.ManageMessages] },
      ...allowed(guild, cfg, type).map((id) => ({ id, allow: TALK })),
    ];
    // A private thread takes no place in the channel list.
    const home = homeOf(guild, cfg, from);
    const channel = cfg.where === 'thread' && home?.threads ? await home.threads.create({ name: nameOf(cfg, user, member, number), type: ChannelType.PrivateThread, invitable: false, autoArchiveDuration: 10080, reason: `Ticket #${number}` }) : await guild.channels.create({
      name: nameOf(cfg, user, member, number), type: ChannelType.GuildText, parent: type.category ?? cfg.category ?? undefined,
      topic: `${type.label} · ${user.tag} · #${number}`, permissionOverwrites: overwrites,
    });
    if (channel.isThread()) await channel.members.add(user.id).catch(() => {}); // refused when they left the server
    return channel;
  }

  // The first messages of a ticket: its card, and a mention that lets people in.
  async function welcome(channel, cfg, id) {
    const t = byId(id);
    const sent = await channel.send(ticketMessage(t, cfg, channel.guild));
    db.run('UPDATE tickets SET message_id = ? WHERE id = ?', sent.id, id);
    await letIn(channel, cfg, allowed(channel.guild, cfg, typeOf(cfg, t.type)), t.user_id);
  }
  async function letIn(channel, cfg, roles, userId) {
    const staff = roles.map((r) => `<@&${r}>`).join(' ');
    const ping = `<@${userId}>${cfg.pingStaff ? ` ${staff}` : ''}`;
    const mention = await channel.send({ content: ping, allowedMentions: { users: [userId], roles } });
    // Only people named in a private thread see it. Named by an edit, the staff gets in without a notification.
    if (channel.isThread() && staff && !cfg.pingStaff) await mention.edit({ content: `${ping} ${staff}`, allowedMentions: { users: [userId], roles } }).catch(() => {});
    setTimeout(() => mention.delete().catch(() => {}), 3000);
  }

  // ---- close -----------------------------------------------------------------
  // Everything written in a ticket, oldest first, 1000 messages at most.
  async function readAll(channel) {
    const out = [];
    let before;
    for (let n = 0; n < 10; n++) {
      const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
      if (!batch?.size) break;
      out.push(...batch.values());
      before = batch.last().id;
    }
    return out.reverse();
  }
  // As a text file.
  const asText = (list) => list.filter((m) => !m.author.bot || m.content || m.attachments.size)
      .map((m) => `[${new Date(m.createdTimestamp).toISOString().replace('T', ' ').slice(0, 19)}] ${m.author.tag}: ${m.content}${m.attachments.size ? ` ${[...m.attachments.values()].map((a) => a.url).join(' ')}` : ''}`).join('\n') || '(empty)';

  // For the site: what is needed to show the conversation. The cards of the bot keep their words.
  const wordsIn = (c) => [c.content, ...(c.components ?? []).flatMap(wordsIn)].filter(Boolean);
  const asPage = (list, guild) => list.map((m) => {
    // An answer written on the site is posted by the bot: it is shown under the name of its author.
    const from = db.get('SELECT user_id FROM ticket_replies WHERE message_id = ?', m.id)?.user_id;
    const who = from ? person(guild, from) : { id: m.author.id, name: m.member?.displayName ?? m.author.displayName ?? m.author.username, avatar: m.author.displayAvatarURL({ size: 64 }) };
    return {
      id: m.id, at: Math.floor(m.createdTimestamp / 1000), bot: !from && !!m.author.bot, ...(from ? { site: true } : {}),
      by: who.id, name: who.name, avatar: who.avatar,
      text: from ? unsigned(m.content) : m.content || (m.components ?? []).flatMap((c) => wordsIn(c.toJSON())).join('\n'),
      files: [...m.attachments.values()].map((a) => ({ name: a.name, url: a.url })),
    };
  }).filter((m) => m.text || m.files.length);

  // ---- Desk: the tickets on the site ---------------------------------------------
  // A member reads their own tickets. The staff of a type reads and handles the tickets of that type; admins, all of them.
  const stop = (text, statusCode = 400) => { throw Object.assign(new Error(text), { statusCode }); };
  const settings = (guildId) => {
    const row = db.get("SELECT config FROM module_config WHERE guild_id = ? AND module = 'tickets'", guildId);
    const found = schema.safeParse(row ? JSON.parse(row.config) : {});
    return found.success ? found.data : schema.parse({});
  };
  const person = (guild, id) => {
    if (!id) return null;
    const m = guild.members.cache.get(id), u = m?.user ?? client.users.cache.get(id);
    return { id, name: m?.displayName ?? u?.displayName ?? id, avatar: (m ?? u)?.displayAvatarURL({ size: 64 }) ?? 'https://cdn.discordapp.com/embed/avatars/0.png' };
  };
  // What someone handles in a server, or null.
  function staffOf(guildId, { userId, adminOf }) {
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return null;
    const cfg = settings(guildId), member = guild.members.cache.get(userId);
    const lead = adminOf.includes(guildId) || !!member?.permissions.has(P.ManageChannels);
    const types = typesOf(cfg).filter((t) => lead || (member && isStaff(member, cfg, t))).map((t) => t.key);
    return types.length ? { guild, cfg, lead, sees: (t) => lead || types.includes(typeOf(cfg, t.type).key) } : null;
  }

  // An answer from the site ends with the name of its author.
  const signed = (text, name) => `${text}\n-# 💬 ${discord.escapeMarkdown(name).slice(0, 80)}`;
  const unsigned = (text) => text.replace(/\n-# 💬 [^\n]*$/, '');
  const savedOf = (id) => JSON.parse(db.get('SELECT messages FROM ticket_transcripts WHERE ticket_id = ?', id)?.messages ?? '[]');
  // Two parts of a conversation. A message that is in both is taken from the second.
  const joined = (old, fresh) => { const ids = new Set(fresh.map((m) => m.id)); return [...old.filter((m) => !ids.has(m.id)), ...fresh]; };
  const roomOf = async (guild, t) => (leaving.get(t.channel_id) === null ? null : guild.channels.cache.get(t.channel_id) ?? await guild.channels.fetch(t.channel_id).catch(() => null));

  // Several people on one page ask Discord once every few seconds.
  const seen = new Map(); // ticket -> { at, list }
  async function lastMessages(guild, channel, t) {
    const known = seen.get(t.id);
    if (known && Date.now() - known.at < 3000) return known.list;
    const list = channel.messages.fetch({ limit: 100 }).then((got) => asPage([...got.values()].reverse(), guild));
    if (seen.size > 200) seen.clear();
    seen.set(t.id, { at: Date.now(), list });
    return list.catch(() => { seen.delete(t.id); return []; });
  }
  // The names behind the mentions of a conversation.
  function namesIn(guild, messages) {
    const text = messages.map((m) => m.text).join('\n');
    const pick = (re, name) => Object.fromEntries([...new Set([...text.matchAll(re)].map((m) => m[1]))].map((id) => [id, name(id)]).filter(([, n]) => n));
    return {
      users: pick(/<@!?(\d{17,20})>/g, (id) => person(guild, id).name),
      roles: pick(/<@&(\d{17,20})>/g, (id) => guild.roles.cache.get(id)?.name),
      channels: pick(/<#(\d{17,20})>/g, (id) => guild.channels.cache.get(id)?.name),
    };
  }
  const short = (guild, t) => ({
    id: t.id, number: t.number, type: t.type_label, closed: !!t.closed, priority: t.priority, user: person(guild, t.user_id), claimed: person(guild, t.claimed_by),
    createdAt: t.created_at, closedAt: t.closed_at, lastActivity: t.last_activity,
  });
  const goneAt = (cfg, savedAt) => (savedAt && cfg.keepDays > 0 ? savedAt + cfg.keepDays * 86400 : null);

  const desk = {
    // The servers where this person handles tickets.
    guilds: (who) => config.guilds.map((id) => staffOf(id, who)).filter(Boolean).map(({ guild }) => ({ id: guild.id, name: guild.name })),

    // view: open, closed, or kept (the conversations that can be read again).
    list({ guildId, view, q = '', before, ...who }) {
      const staff = staffOf(guildId, who);
      if (!staff) return null;
      const { guild, cfg, lead } = staff;
      const FROM = 'FROM tickets t LEFT JOIN ticket_transcripts s ON s.ticket_id = t.id WHERE t.guild_id = ?';
      const args = [guildId];
      let mine = '';
      if (!lead) {
        // A type that was removed counts as the first one, like everywhere.
        const all = typesOf(cfg).map((t) => t.key), ok = all.filter((key) => staff.sees({ type: key })), marks = (l) => l.map(() => '?').join();
        mine = ` AND (t.type IN (${marks(ok)})${ok.includes(all[0]) ? ` OR t.type NOT IN (${marks(all)})` : ''})`;
        args.push(...ok, ...(ok.includes(all[0]) ? all : []));
      }
      const VIEWS = { open: 't.closed = 0', closed: 't.closed = 1', kept: 't.closed = 1 AND s.ticket_id IS NOT NULL' };
      const counts = db.get(`SELECT ${Object.entries(VIEWS).map(([k, w]) => `COALESCE(SUM(${w}), 0) AS "${k}"`).join(', ')} ${FROM}${mine}`, ...args);
      let find = '';
      const word = q.trim().toLowerCase(), number = /^#?(\d{1,9})$/.exec(word)?.[1];
      if (number) { find = ' AND t.number = ?'; args.push(Number(number)); } else if (word) {
        const people = /^\d{17,20}$/.test(word) ? [word] : guild.members.cache.filter((m) => `${m.displayName} ${m.user.username}`.toLowerCase().includes(word)).map((m) => m.id).slice(0, 200);
        find = ` AND (instr(lower(t.type_label), ?) > 0${people.length ? ` OR t.user_id IN (${people.map(() => '?').join()})` : ''})`;
        args.push(word, ...people);
      }
      if (before) { find += ' AND t.id < ?'; args.push(before); }
      const rows = db.all(`SELECT t.*, s.saved_at ${FROM}${mine} AND ${VIEWS[view]}${find} ORDER BY t.id DESC LIMIT 51`, ...args);
      return { lead, counts: { ...counts }, keepDays: cfg.keepDays, items: rows.slice(0, 50).map((t) => ({ ...short(guild, t), kept: !!t.saved_at, goneAt: goneAt(cfg, t.saved_at) })), more: rows.length > 50 };
    },

    async get({ id, ...who }) {
      const t = byId(id), guild = t && client.guilds.cache.get(t.guild_id);
      if (!guild) return null;
      const staff = staffOf(guild.id, who), handles = !!staff?.sees(t);
      if (!handles && t.user_id !== who.userId) return null;
      const cfg = settings(guild.id), open = !t.closed;
      const saved = savedOf(t.id), channel = await roomOf(guild, t);
      const live = channel && (open || !saved.length) ? await lastMessages(guild, channel, t) : [];
      const messages = joined(saved, live);
      await guild.members.fetch(t.user_id).catch(() => client.users.fetch(t.user_id).catch(() => {}));
      return {
        ...short(guild, t), server: guild.name, reason: t.close_reason, closedBy: person(guild, t.closed_by), answers: JSON.parse(t.answers || '[]'),
        messages: messages.map((m) => (m.site ? { ...m, mine: m.by === who.userId } : m)), names: namesIn(guild, messages), cut: live.length === 100,
        goneAt: goneAt(cfg, !open && db.get('SELECT saved_at FROM ticket_transcripts WHERE ticket_id = ?', t.id)?.saved_at),
        link: channel ? `https://discord.com/channels/${guild.id}/${channel.id}` : null,
        history: db.all('SELECT * FROM tickets WHERE guild_id = ? AND user_id = ? AND id != ? ORDER BY id DESC LIMIT 20', guild.id, t.user_id, t.id)
          .filter((x) => t.user_id === who.userId || staff.sees(x)).map((x) => ({ id: x.id, number: x.number, type: x.type_label, closed: !!x.closed, createdAt: x.created_at })),
        staff: handles ? {
          lead: staff.lead, room: !!channel, typeKey: typeOf(cfg, t.type).key,
          noText: !client.options.intents.has(discord.GatewayIntentBits.MessageContent),
          types: typesOf(cfg).map((x) => ({ key: x.key, label: x.label })),
          priorities: PRIORITIES.map((p) => ({ key: p.key, emoji: p.emoji, name: p.name })),
          people: guild.members.cache.filter((m) => !m.user.bot && isStaff(m, cfg, typeOf(cfg, t.type))).map((m) => ({ id: m.id, name: m.displayName })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 100),
          notes: db.all('SELECT * FROM ticket_notes WHERE ticket_id = ? ORDER BY id', t.id).map((n) => ({ id: n.id, by: person(guild, n.author_id), text: n.text, at: n.created_at, mine: n.author_id === who.userId })),
        } : null,
      };
    },

    // Everything the staff does from the site. The answer is the ticket as it is after that.
    async act({ id, action, body, ...who }) {
      const t = byId(id), staff = t && staffOf(t.guild_id, who);
      if (!staff?.sees(t) || !Object.hasOwn(deeds, action)) return null;
      if (!db.get("SELECT enabled FROM module_config WHERE guild_id = ? AND module = 'tickets'", t.guild_id)?.enabled) stop(T('Turn the Tickets module on first.', "Active d'abord le module Tickets."));
      if (acting.has(t.id)) stop(T('Someone is already changing this ticket. Try again.', 'Quelqu\'un modifie déjà ce ticket. Réessaie.'), 409);
      acting.add(t.id);
      try { await deeds[action](t, staff, body, who.userId); } finally { acting.delete(t.id); seen.delete(t.id); }
      return { ticket: await desk.get({ id, ...who }) };
    },
  };
  const acting = new Set(); // tickets being changed from the site
  const words = (max) => z.string().trim().min(1).max(max);
  const openRoom = async (guild, t) => {
    if (t.closed) stop(T('This ticket is closed. Restore it first.', "Ce ticket est fermé. Restaure-le d'abord."));
    return await roomOf(guild, t) ?? stop(T('The channel of this ticket is gone.', "Le salon de ce ticket n'existe plus."));
  };
  const refused = () => stop(T('Discord refused. Check the permissions of the bot in that channel.', 'Discord a refusé. Vérifie les permissions du bot dans ce salon.'));
  const redraw = async (guild, cfg, id) => { const t = byId(id), channel = await roomOf(guild, t); if (t.message_id) await channel?.messages.edit(t.message_id, ticketMessage(t, cfg, guild)).catch(() => {}); };

  const deeds = {
    async reply(t, { guild }, body, by) {
      const { text } = z.object({ text: words(1800) }).parse(body);
      const channel = await openRoom(guild, t);
      const sent = await channel.send({ content: signed(text, person(guild, by).name), allowedMentions: { parse: [], users: [t.user_id] } }).catch(refused);
      db.run('INSERT INTO ticket_replies (message_id, ticket_id, guild_id, user_id) VALUES (?, ?, ?, ?)', sent.id, t.id, guild.id, by);
      db.run('UPDATE tickets SET last_activity = ? WHERE id = ?', now(), t.id);
    },
    async editReply(t, { guild }, body, by) {
      const { message, text } = z.object({ message: snowflake, text: words(1800) }).parse(body);
      if (db.get('SELECT user_id FROM ticket_replies WHERE message_id = ? AND ticket_id = ?', message, t.id)?.user_id !== by) stop(T('You can only change your own answers.', 'Tu peux seulement modifier tes propres réponses.'), 403);
      await (await openRoom(guild, t)).messages.edit(message, { content: signed(text, person(guild, by).name), allowedMentions: { parse: [], users: [t.user_id] } }).catch(refused);
    },
    async deleteReply(t, { guild, lead }, body, by) {
      const { message } = z.object({ message: snowflake }).parse(body);
      const owner = db.get('SELECT user_id FROM ticket_replies WHERE message_id = ? AND ticket_id = ?', message, t.id)?.user_id;
      if (!owner || (owner !== by && !lead)) stop(T('You can only delete your own answers.', 'Tu peux seulement supprimer tes propres réponses.'), 403);
      await (await openRoom(guild, t)).messages.delete(message).catch(refused);
      db.run('DELETE FROM ticket_replies WHERE message_id = ?', message);
    },
    async edit(t, { guild, cfg, lead }, body, by) {
      const d = z.object({ type: z.string().max(12), priority: z.enum(PRIORITIES.map((p) => p.key)), claimed: snowflake.nullable(), reason: z.string().trim().max(500) }).partial().strict().parse(body);
      if (d.type !== undefined && d.type !== typeOf(cfg, t.type).key) {
        const type = typesOf(cfg).find((x) => x.key === d.type) ?? stop(T('This type no longer exists.', "Ce type n'existe plus."));
        if (!t.closed) await moveTo(guild, cfg, t, type);
        db.run('UPDATE tickets SET type = ?, type_label = ? WHERE id = ?', type.key, type.label, t.id);
      }
      if (d.priority) db.run('UPDATE tickets SET priority = ? WHERE id = ?', d.priority, t.id);
      if (d.claimed !== undefined && d.claimed !== t.claimed_by) {
        if (t.claimed_by && t.claimed_by !== by && !lead) stop(T('Someone else is handling this ticket.', "Quelqu'un d'autre s'occupe de ce ticket."), 403);
        const m = d.claimed && guild.members.cache.get(d.claimed);
        if (d.claimed && !(m && (isStaff(m, cfg, typeOf(cfg, d.type ?? t.type)) || (d.claimed === by && lead)))) stop(T('This person is not in the staff of this ticket.', "Cette personne ne fait pas partie de l'équipe de ce ticket."));
        db.run('UPDATE tickets SET claimed_by = ? WHERE id = ?', d.claimed, t.id);
      }
      if (d.reason !== undefined && t.closed) db.run('UPDATE tickets SET close_reason = ? WHERE id = ?', d.reason || null, t.id);
      await redraw(guild, cfg, t.id);
    },
    note(t, staff, body, by) { db.run('INSERT INTO ticket_notes (ticket_id, guild_id, author_id, text, created_at) VALUES (?, ?, ?, ?, ?)', t.id, t.guild_id, by, z.object({ text: words(1000) }).parse(body).text, now()); },
    deleteNote(t, { lead }, body, by) { db.run('DELETE FROM ticket_notes WHERE id = ? AND ticket_id = ? AND (author_id = ? OR ?)', z.object({ note: z.number().int() }).parse(body).note, t.id, by, lead ? 1 : 0); },
    async close(t, { guild, cfg }, body, by) {
      const { reason } = z.object({ reason: z.string().trim().max(500).default('') }).parse(body);
      if (t.closed) return;
      const channel = await roomOf(guild, t);
      if (channel) await closeTicket(guild, channel, t, cfg, by, reason || null);
      else db.run('UPDATE tickets SET closed = 1, closed_at = ?, closed_by = ?, close_reason = ? WHERE id = ?', now(), by, reason || null, t.id);
    },
    restore: shared(async (t, { guild, cfg }, body, by) => {
      if (!t.closed) return;
      const user = await client.users.fetch(t.user_id).catch(() => null) ?? stop(T('This account no longer exists.', "Ce compte n'existe plus."));
      const type = typeOf(cfg, t.type), was = await roomOf(guild, t);
      // Closed a moment ago: its channel must not go away any more.
      clearTimeout(leaving.get(t.channel_id));
      leaving.delete(t.channel_id);
      const channel = was ?? await makeRoom(guild, cfg, type, { user, member: guild.members.cache.get(user.id), number: t.number }).catch(refused);
      if (was?.isThread()) { await was.setArchived(false).catch(() => {}); await was.setLocked(false).catch(() => {}); } else if (was) await was.permissionOverwrites.edit(user.id, { SendMessages: true }).catch(() => {});
      db.run('UPDATE tickets SET closed = 0, closed_at = NULL, closed_by = NULL, close_reason = NULL, channel_id = ?, last_activity = ? WHERE id = ?', channel.id, now(), t.id);
      if (was) await redraw(guild, cfg, t.id); else await welcome(channel, cfg, t.id);
      await channel.send(v2.msg(v2.card({ color: 0x23a559, parts: [
        v2.text(`🔓 ${fill(T('Ticket restored by <@{by}>.', 'Ticket restauré par <@{by}>.'), { by })}`),
        !was && savedOf(t.id).length ? v2.row(v2.button(pageOf(t), T('Read the earlier messages', 'Lire les messages précédents'))) : null,
      ] }))).catch(() => {});
    }),
  };

  // Another type can have other staff and another category.
  async function moveTo(guild, cfg, t, type) {
    const channel = await roomOf(guild, t);
    if (!channel) return;
    const before = staffRolesOf(cfg, typeOf(cfg, t.type)), after = allowed(guild, cfg, type), added = after.filter((r) => !before.includes(r));
    if (channel.isThread()) { if (added.length) await letIn(channel, cfg, added, t.user_id); return; }
    try {
      for (const r of before.filter((x) => !after.includes(x))) await channel.permissionOverwrites.delete(r);
      for (const r of added) await channel.permissionOverwrites.edit(r, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true, EmbedLinks: true });
      const parent = type.category ?? cfg.category;
      if (parent && parent !== channel.parentId && guild.channels.cache.has(parent)) await channel.setParent(parent, { lockPermissions: false });
    } catch { refused(); }
  }

  const leaving = new Map(); // channel -> its timer while it can still be stopped, null once Discord was told to delete it
  const closeTicket = shared(async (guild, channel, t, cfg, by, reason) => {
    const mins = Math.max(1, Math.round((now() - t.created_at) / 60));
    const keep = web && cfg.keepDays !== 0;
    const page = keep ? savedOf(t.id) : [];
    const said = keep || cfg.logChannel || cfg.dmTranscript ? await readAll(channel) : [];
    if (keep) db.run('INSERT OR REPLACE INTO ticket_transcripts (ticket_id, guild_id, user_id, messages, saved_at) VALUES (?, ?, ?, ?, ?)', t.id, t.guild_id, t.user_id, JSON.stringify(joined(page, asPage(said, guild))), now());
    const link = keep ? v2.row(v2.button(pageOf(t), T('Read it on the site', 'La lire sur le site'))) : null;
    const file = cfg.logChannel || cfg.dmTranscript ? new AttachmentBuilder(Buffer.from(asText(said), 'utf8'), { name: `ticket-${String(t.number).padStart(4, '0')}.txt` }) : null;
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
      await log.send(v2.msg(v2.card({ color: 0x80848e, parts: [v2.text(summary), link] }))).catch(() => {});
      if (file) await log.send({ files: [file] }).catch(() => {});
    }
    if (cfg.dmTranscript || (keep && cfg.dmLink)) {
      const user = await client.users.fetch(t.user_id).catch(() => null);
      await user?.send({ ...v2.msg(v2.card({ color: 0x80848e, parts: [v2.text(summary), v2.text(`-# ${guild.name}`), link] })) }).then(() => cfg.dmTranscript && user.send({ files: [file] })).catch(() => {});
    }
    db.run('UPDATE tickets SET closed = 1, closed_at = ?, closed_by = ?, close_reason = ? WHERE id = ?', now(), by, reason ?? null, t.id);
    if (cfg.closeMode === 'lock' && by) {
      if (!channel.isThread()) await channel.permissionOverwrites.edit(t.user_id, { SendMessages: false }).catch(() => {});
      const fresh = ticketOf(channel.id);
      await channel.messages.fetch(t.message_id).then((m) => m.edit(ticketMessage(fresh, cfg, guild))).catch(() => {});
      await channel.send(v2.msg(v2.card({ color: 0x80848e, parts: [v2.text(`🔒 ${T('Ticket closed.', 'Ticket fermé.')}${reason ? `\n> ${reason}` : ''}`)] })));
      if (channel.isThread()) await channel.setLocked(true).catch(() => {});
    } else {
      await channel.send(v2.msg(v2.card({ color: 0xf23f43, parts: [v2.text(`🔒 ${T('Closing this ticket in 5 seconds.', 'Fermeture du ticket dans 5 secondes.')}${reason ? `\n> ${reason}` : ''}`)] })));
      leaving.set(channel.id, setTimeout(() => {
        leaving.set(channel.id, null);
        channel.delete().catch(() => {}).finally(() => leaving.delete(channel.id));
      }, 5000));
    }
  });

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
      return create(i, cfg, type, readAnswers(i, type.questions));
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
      if (t.claimed_by && t.claimed_by !== i.user.id && !i.member.permissions.has(P.ManageChannels)) return reply(i, fill(T('Already handled by <@{user}>.', 'Déjà pris en charge par <@{user}>.'), { user: t.claimed_by }));
      db.run('UPDATE tickets SET claimed_by = ? WHERE id = ?', t.claimed_by ? null : i.user.id, t.id);
      return i.update(ticketMessage(ticketOf(t.channel_id), cfg, i.guild));
    }
    if (kind === 'prio') {
      return i.reply(v2.msg(v2.card({ parts: [v2.text(`### ${T('Priority of this ticket', 'Priorité de ce ticket')}`), v2.row(PRIORITIES.map((p) => v2.button(`tickets:setprio:${p.key}`, T(p.name.en, p.name.fr), p.key === t.priority ? 'primary' : 'secondary', p.emoji)))] }), { ephemeral: true }));
    }
    if (kind === 'setprio' && PRIORITIES.some((p) => p.key === arg)) {
      db.run('UPDATE tickets SET priority = ? WHERE id = ?', arg, t.id);
      await i.update(v2.msg(v2.card({ color: prio(arg).color, parts: [v2.text(`${prio(arg).emoji} ${T(prio(arg).name.en, prio(arg).name.fr)}`)] }), { ephemeral: true }));
      return void await i.channel.messages.edit(t.message_id, ticketMessage(ticketOf(t.channel_id), cfg, i.guild)).catch(() => {});
    }
    if (kind === 'add') {
      for (const id of i.values) if (i.channel.isThread()) await i.channel.members.add(id); else await i.channel.permissionOverwrites.edit(id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true });
      return shared(() => i.reply({ ...v2.msg(v2.card({ parts: [v2.text(fill(T('Added {x} to the ticket.', '{x} ajouté(s) au ticket.'), { x: i.values.map((v) => `<@${v}>`).join(' ') }))] }), { users: i.values }) }))();
    }
    if (kind === 'reopen') {
      db.run('UPDATE tickets SET closed = 0, closed_at = NULL, last_activity = ? WHERE id = ?', now(), t.id);
      if (i.channel.isThread()) await i.channel.setLocked(false).catch(() => {}); else await i.channel.permissionOverwrites.edit(t.user_id, { SendMessages: true }).catch(() => {});
      return i.update(ticketMessage(ticketOf(t.channel_id), cfg, i.guild));
    }
    if (kind === 'delete') {
      await reply(i, T('Deleting…', 'Suppression…'));
      return i.channel.delete().catch(() => {});
    }
  }

  // ---- setup -------------------------------------------------------------------
  // The category, the public channel with the panel, the private log, and settings that work.
  async function setup({ cfg, guild, body, publish, save }) {
    const wrong = (text) => { throw Object.assign(new Error(text), { status: 400 }); };
    if (!guild.members.me.permissions.has(P.ManageChannels)) wrong(T('The bot needs Manage Channels.', 'Le bot a besoin de Gérer les salons.'));
    const picked = z.array(snowflake).max(10).catch([]).parse(body.staffRoles).filter((r) => r !== guild.id && guild.roles.cache.has(r));
    const staffRoles = picked.length ? picked : cfg.staffRoles;
    const docs = String(body.docs ?? '').trim();
    if (docs && !/^https?:\/\/\S{3,300}$/.test(docs)) wrong(T('The link must start with https://', 'Le lien doit commencer par https://'));
    if (body.category && guild.channels.cache.get(body.category)?.type !== ChannelType.GuildCategory) wrong(T('Pick a category.', 'Choisis une catégorie.'));
    // Refused roles stop here, before anything is made.
    save({ staffRoles });
    const find = (type, name, parent) => guild.channels.cache.find((c) => c.type === type && c.name === name && (!parent || c.parentId === parent));
    const bot = { id: client.user.id, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory] };
    const wanted = body.category || cfg.category;
    const category = (wanted && guild.channels.cache.get(wanted)) || find(ChannelType.GuildCategory, '🆘┆SUPPORT')
      || await guild.channels.create({ name: '🆘┆SUPPORT', type: ChannelType.GuildCategory, permissionOverwrites: [bot], reason: 'Tickets' });
    const channel = find(ChannelType.GuildText, '🎫┆tickets', category.id) ?? await guild.channels.create({
      name: '🎫┆tickets', type: ChannelType.GuildText, parent: category.id, reason: 'Tickets',
      permissionOverwrites: [{ id: guild.id, allow: [P.ViewChannel, P.ReadMessageHistory], deny: [P.SendMessages] }, bot],
    });
    const log = (cfg.logChannel && guild.channels.cache.get(cfg.logChannel)) || await logChannel(guild, '🗂️┆tickets', staffRoles);
    const rules = guild.channels.cache.get(body.rules);
    const extra = [rules && fill(T('📜 Read the rules first: {rules}', "📜 Lis d'abord les règles : {rules}"), { rules }), docs && fill(T('📚 Your answer may be here: {docs}', '📚 Ta réponse est peut-être ici : {docs}'), { docs })].filter((l) => l && !cfg.panelText.includes(l));
    const done = save({ category: category.id, logChannel: log.id, keepDays: cfg.keepDays || 30, panelText: [cfg.panelText, ...extra].join('\n').slice(0, 1000) }, true);
    await publish(panelMessage(done, guild), 'panel', channel);
    return { message: [fill(T('The panel is in #{name}. Tickets open in {name2}, transcripts go to #{name3}.', "Le panneau est dans #{name}. Les tickets s'ouvrent dans {name2}, les transcriptions vont dans #{name3}."), { name: channel.name, name2: category.name, name3: log.name }),
      staffRoles.length ? null : T('No staff role is chosen: only people with Manage Channels see the tickets.', "Aucun rôle d'équipe choisi : seules les personnes avec Gérer les salons voient les tickets.")].filter(Boolean).join('\n') };
  }

  // ---- module ------------------------------------------------------------------
  const schema = z.object({
      panelTitle: z.string().max(100).default(() => tr({ en: 'Support' })),
      panelText: z.string().max(1000).default(() => tr({ en: 'Need help? Press the button to open a private ticket with the staff.' })),
      panelColor: z.string().regex(/^#[0-9a-f]{6}$/i).default('#5865f2'),
      panelImage: z.string().max(500).default(''),
      panelFooter: z.string().max(200).default(''),
      showServerIcon: z.boolean().default(true),
      panelMode: z.enum(['buttons', 'select']).default('buttons'),
      listTypes: z.boolean().default(true),
      buttonLabel: z.string().max(80).default(() => tr({ en: 'Open a ticket' })),
      buttonEmoji: z.string().max(40).default('🎫'),
      buttonStyle: z.enum(['primary', 'secondary', 'success', 'danger']).default('primary'),
      types: z.array(typeSchema).max(10).default([]),
      where: z.enum(['channel', 'thread']).default('channel'),
      category: snowflake.nullable().default(null),
      staffRoles: z.array(snowflake).max(10).default([]),
      pingStaff: z.boolean().default(true),
      blockedRoles: z.array(snowflake).max(10).default([]),
      maxOpen: z.number().int().min(1).max(10).default(1),
      cooldown: z.number().int().min(0).max(3600).default(0),
      nameTemplate: z.string().trim().min(1).max(90).default('ticket-{number}'),
      welcomeText: z.string().max(1500).default(() => tr({ en: 'Hi {user}, describe what you need. A staff member will answer here.' })),
      claim: z.boolean().default(true),
      priority: z.boolean().default(true),
      allowUserClose: z.boolean().default(true),
      closeConfirm: z.boolean().default(true),
      closeReason: z.boolean().default(false),
      closeMode: z.enum(['delete', 'lock']).default('delete'),
      logChannel: snowflake.nullable().default(null),
      dmTranscript: z.boolean().default(false),
      autoCloseHours: z.number().int().min(0).max(720).default(0),
      threadChannel: snowflake.nullable().default(null),
      // A menu sends its value as text. -1 = for ever.
      ...(web ? { keepDays: z.coerce.number().int().min(-1).max(3650).default(0), dmLink: z.boolean().default(true) } : {}),
    });
  return {
    memberLanguage: true,
    schema,
    ...(web ? { desk } : {}),
    onErase(userId, guildId) {
      // Their tickets are gone by now: so is what the staff wrote about them.
      for (const table of ['ticket_notes', 'ticket_replies']) db.run(`DELETE FROM ${table} WHERE ticket_id NOT IN (SELECT id FROM tickets)`);
      // What this person wrote in the tickets of others goes too.
      for (const r of db.all('SELECT ticket_id, messages FROM ticket_transcripts WHERE messages LIKE ? AND (? IS NULL OR guild_id = ?)', `%"by":"${userId}"%`, guildId ?? null, guildId ?? null)) {
        db.run('UPDATE ticket_transcripts SET messages = ? WHERE ticket_id = ?', JSON.stringify(JSON.parse(r.messages).filter((m) => m.by !== userId)), r.ticket_id);
      }
    },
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
        blank: { label: tr({ en: 'New type' }), emoji: '', description: '', category: null, staffRoles: [], questions: [] },
        fields: [
          { key: 'label', type: 'text', label: { en: 'Name', fr: 'Nom' } },
          { key: 'emoji', type: 'text', label: { en: 'Emoji', fr: 'Émoji' } },
          { key: 'description', type: 'text', label: { en: 'Short description', fr: 'Courte description' } },
          { key: 'category', type: 'category', label: { en: 'Category for these tickets (empty = default)', fr: 'Catégorie de ces tickets (vide = par défaut)' } },
          { key: 'staffRoles', type: 'roles', label: { en: 'Extra staff roles for this type', fr: 'Rôles du personnel en plus pour ce type' } },
          questionsField,
        ] },

      { type: 'group', label: { en: 'Tickets', fr: 'Tickets' } },
      { key: 'where', type: 'select', label: { en: 'A new ticket is', fr: 'Un nouveau ticket est' }, help: { en: 'A private thread keeps your channel list short, and a server holds 500 channels at most. Staff see it once they are pinged, or with Manage Threads.', fr: "Un fil privé garde ta liste de salons courte, et un serveur contient 500 salons au maximum. L'équipe le voit une fois mentionnée, ou avec Gérer les fils." }, options: [{ value: 'channel', label: { en: 'A private channel', fr: 'Un salon privé' } }, { value: 'thread', label: { en: 'A private thread', fr: 'Un fil privé' } }] },
      { key: 'threadChannel', type: 'channel', label: { en: 'Channel that holds the private threads (empty = the one of the panel)', fr: 'Salon qui contient les fils privés (vide = celui du panneau)' }, help: { en: 'Members must be able to see it.', fr: 'Les membres doivent pouvoir le voir.' } },
      { key: 'category', type: 'category', label: { en: 'Category for new tickets', fr: 'Catégorie des nouveaux tickets' } },
      { key: 'staffRoles', type: 'roles', label: { en: 'Staff roles that see every ticket', fr: 'Rôles du personnel qui voient tous les tickets' } },
      { key: 'pingStaff', type: 'bool', label: { en: 'Ping the staff when a ticket opens', fr: "Mentionner le personnel à l'ouverture" } },
      { key: 'welcomeText', type: 'textarea', label: { en: 'Message inside the ticket', fr: 'Message dans le ticket' }, help: { en: 'Variables: {user} {number} {type} {server}', fr: 'Variables : {user} {number} {type} {server}' } },
      { key: 'nameTemplate', type: 'text', label: { en: 'Channel name', fr: 'Nom du salon' }, help: { en: 'Variables: {number} {username} {nickname}', fr: 'Variables : {number} {username} {nickname}' } },
      { key: 'maxOpen', type: 'number', label: { en: 'Open tickets per member', fr: 'Tickets ouverts par membre' } },
      { key: 'cooldown', type: 'number', unit: 's', label: { en: 'Wait between two tickets (0 = none)', fr: 'Attente entre deux tickets (0 = aucune)' } },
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
      { key: 'dmTranscript', type: 'bool', label: { en: 'Send the transcript to the member as a file, by private message', fr: 'Envoyer la transcription au membre en fichier, en message privé' } },
      ...(web ? [{ key: 'keepDays', type: 'select', label: { en: 'Transcripts on the site', fr: 'Transcriptions sur le site' }, help: { en: 'The staff finds them in Dashboard, Tickets. The member reads theirs after signing in. A shorter time also deletes the older ones that are already kept.', fr: "L'équipe les trouve dans Tableau de bord, Tickets. Le membre lit les siennes après s'être connecté. Un délai plus court efface aussi les plus vieilles déjà gardées." }, options: [
        { value: 0, label: { en: 'Do not keep them', fr: 'Ne pas les garder' } },
        { value: 30, label: { en: 'Delete after 30 days', fr: 'Effacer après 30 jours' } },
        { value: 60, label: { en: 'Delete after 60 days', fr: 'Effacer après 60 jours' } },
        { value: 90, label: { en: 'Delete after 90 days', fr: 'Effacer après 90 jours' } },
        { value: 365, label: { en: 'Delete after 365 days', fr: 'Effacer après 365 jours' } },
        { value: -1, label: { en: 'Keep them forever', fr: 'Les garder pour toujours' } }] },
      { key: 'dmLink', type: 'bool', label: { en: 'Send the member a link to the transcript by private message', fr: 'Envoyer au membre le lien de la transcription en message privé' }, help: { en: 'When the ticket closes. Needs the transcripts on the site.', fr: 'À la fermeture du ticket. Demande les transcriptions sur le site.' } }] : []),
      { key: 'autoCloseHours', type: 'number', label: { en: 'Close when nobody writes for (0 = never)', fr: "Fermer quand personne n'écrit pendant (0 = jamais)" } },
    ],
    presets: [
      { key: 'simple', label: { en: 'One button', fr: 'Un seul bouton' }, config: { types: [], buttonLabel: tr({ en: 'Open a ticket' }), buttonEmoji: '🎫' } },
      { key: 'support', label: { en: 'Support', fr: 'Soutien' }, config: { panelTitle: tr({ en: 'Support' }), panelText: tr({ en: 'What do you need help with?' }), panelMode: 'buttons', types: [
        { key: 'help', label: tr({ en: 'Help' }), emoji: '🆘', description: tr({ en: 'A question or a problem' }), category: null, staffRoles: [], questions: fromText(tr({ en: 'What is going on?' })) },
        { key: 'bug', label: tr({ en: 'Bug' }), emoji: '🐛', description: tr({ en: 'Something does not work' }), category: null, staffRoles: [], questions: fromText(tr({ en: 'What happened?\nHow can we see it too?' })) },
        { key: 'report', label: tr({ en: 'Report' }), emoji: '🚨', description: tr({ en: 'Report someone in private' }), category: null, staffRoles: [], questions: fromText(tr({ en: 'Who is it?\nWhat happened?\nLinks or proof' })) },
        { key: 'partner', label: tr({ en: 'Partnership' }), emoji: '🤝', description: tr({ en: 'Work with us' }), category: null, staffRoles: [], questions: fromText(tr({ en: 'Tell us about your community' })) }] } },
      { key: 'roleplay', label: { en: 'Roleplay (French)', fr: 'RP' }, config: { panelTitle: 'Besoin du staff ?', panelText: 'Choisis la raison de ton ticket.', panelMode: 'select', buttonLabel: 'Ouvrir un ticket', welcomeText: 'Salut {user}, décris ta demande. Un membre du staff te répondra ici.', types: [
        { key: 'plainte', label: 'Plainte joueur', emoji: '⚖️', description: 'Bris de règlement en jeu', category: null, staffRoles: [], questions: fromText('Qui est visé ?\nDate et heure\nQue s\'est-il passé ?\nLien de la preuve vidéo') },
        { key: 'mort', label: 'Mort RP', emoji: '💀', description: 'Demande de mort RP', category: null, staffRoles: [], questions: fromText('Personnages impliqués\nRésumé de la scène') },
        { key: 'remb', label: 'Remboursement', emoji: '💰', description: 'Objet ou véhicule perdu', category: null, staffRoles: [], questions: fromText('Qu\'as-tu perdu ?\nPourquoi ?\nPreuve') },
        { key: 'boutique', label: 'Boutique', emoji: '🛒', description: 'Un achat', category: null, staffRoles: [], questions: fromText('Numéro de transaction\nQuel est le problème ?') },
        { key: 'autre', label: 'Autre', emoji: '💬', description: '', category: null, staffRoles: [], questions: [] }] } },
    ],
    previews: ({ cfg, guild, member }) => { const type = typesOf(cfg)[0]; return [{ label: { en: 'Inside a ticket', fr: 'Dans un ticket' }, payload: () => ticketMessage({ user_id: member.id, number: 1, type: type.key, type_label: type.label, priority: 'normal', created_at: now() - 60, closed: 0, claimed_by: null, answers: JSON.stringify(type.questions.map((q) => ({ q: q.label, a: '…' }))) }, cfg, guild) }]; },
    actions: [...(can.includes('save') ? [{
      key: 'setup',
      label: { en: 'Set up everything', fr: 'Tout installer' },
      help: { en: 'Makes the category, the ticket channel with its panel and a private log channel with the other logs, then turns the module on.', fr: "Crée la catégorie, le salon des tickets avec son panneau et un journal privé avec les autres journaux, puis active le module." },
      fields: [
        { key: 'staffRoles', type: 'roles', default: [], label: { en: 'Who answers the tickets', fr: 'Qui répond aux tickets' } },
        { key: 'category', type: 'category', default: '', label: { en: 'Category (empty = a new one)', fr: 'Catégorie (vide = une nouvelle)' } },
        { key: 'rules', type: 'channel', default: '', label: { en: 'Rules channel to show on the panel (optional)', fr: 'Salon des règles à montrer sur le panneau (optionnel)' } },
        { key: 'docs', type: 'text', default: '', label: { en: 'Link to your help pages (optional)', fr: "Lien vers tes pages d'aide (optionnel)" } }],
      run: setup,
    }] : []), {
      key: 'panel',
      channel: true, preview: true,
      label: { en: 'Post the ticket panel', fr: 'Publier le panneau de tickets' },
      help: { en: 'Save first. Posting again in the same channel updates the existing message.', fr: 'Enregistre d\'abord. Publier de nouveau dans le même salon met à jour le message existant.' },
      run: async ({ cfg, guild, publish }) => { await publish(panelMessage(cfg, guild)); },
    }],
    userData: [{ table: 'tickets', column: 'user_id', hide: ['claimed_by', 'closed_by'], label: { en: 'Your tickets and the answers you gave when opening them', fr: "Tes tickets et les réponses données à l'ouverture" } },
      { table: 'ticket_replies', column: 'user_id', label: { en: 'Your answers to tickets, sent from the site', fr: 'Tes réponses aux tickets, envoyées depuis le site' } },
      { table: 'ticket_notes', column: 'author_id', label: { en: 'Your notes about tickets', fr: 'Tes notes sur les tickets' } },
      { table: 'ticket_transcripts', column: 'user_id', label: { en: 'The conversations of your tickets, kept for the site', fr: 'Les conversations de tes tickets, gardées pour le site' } }],
    tables: ['tickets', 'ticket_transcripts', 'ticket_replies', 'ticket_notes'],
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
      'CREATE TABLE ticket_transcripts (ticket_id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, messages TEXT NOT NULL, saved_at INTEGER NOT NULL);',
      `CREATE TABLE ticket_replies (message_id TEXT PRIMARY KEY, ticket_id INTEGER NOT NULL, guild_id TEXT NOT NULL, user_id TEXT NOT NULL);
       CREATE TABLE ticket_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER NOT NULL, guild_id TEXT NOT NULL, author_id TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL);
       CREATE INDEX ticket_notes_ticket ON ticket_notes(ticket_id);
       CREATE INDEX tickets_guild ON tickets(guild_id, id);`,
    ],
    commands: [{
      data: new SlashCommandBuilder().setName('ticket').setDescription('Open a ticket with the staff').setDescriptionLocalizations({ fr: "Ouvrir un ticket avec l'équipe" }).setContexts(0)
        .addStringOption((o) => o.setName('type').setDescription('What it is about').setDescriptionLocalizations({ fr: "De quoi il s'agit" }).setAutocomplete(true)),
      autocomplete(i, { cfg }) { const typed = i.options.getFocused().toLowerCase(); return i.respond(typesOf(cfg).filter((t) => t.label.toLowerCase().includes(typed)).slice(0, 25).map((t) => ({ name: t.label.slice(0, 100), value: t.key }))); },
      execute(i, { cfg }) {
        const key = i.options.getString('type');
        const types = typesOf(cfg);
        if (types.length > 1 && !types.some((t) => t.key === key)) return i.reply(v2.msg(v2.card({ color: v2.hex(cfg.panelColor), parts: [v2.text(`### ${T('What is it about?', "De quoi s'agit-il ?")}`), new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('tickets:pick').addOptions(types.map((t) => ({ label: t.label.slice(0, 100), value: t.key, ...(t.description ? { description: t.description } : {}), ...(emo(t.emoji) ? { emoji: emo(t.emoji) } : {}) }))))] }), { ephemeral: true }));
        return start(i, cfg, key);
      },
    }],
    events: {
      threadDelete({ }, thread) { db.run('UPDATE tickets SET closed = 1, closed_at = ? WHERE channel_id = ? AND closed = 0', now(), thread.id); },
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
          const channel = guild.channels.cache.get(t.channel_id) ?? await guild.channels.fetch(t.channel_id).catch(() => null);
          if (!channel) { db.run('UPDATE tickets SET closed = 1 WHERE id = ?', t.id); continue; }
          await closeTicket(guild, channel, t, { ...cfg, closeMode: 'delete' }, null, T('No activity.', 'Aucune activité.'));
        }
      },
    }, {
      // Runs with the module off too: what was promised to be deleted is deleted.
      every: 6 * 3600_000, always: true,
      run({ cfg, guildId }) {
        const days = cfg.keepDays ?? 0;
        if (days < 0) return;
        // A restored ticket keeps its earlier messages until it is closed again.
        db.run('DELETE FROM ticket_transcripts WHERE guild_id = ? AND saved_at < ? AND ticket_id NOT IN (SELECT id FROM tickets WHERE closed = 0)', guildId, now() - days * 86400);
      },
    }],
    interactions,
  };
};
