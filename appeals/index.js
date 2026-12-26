export default ({ z, discord, client, db, tr, now, v2, send, config, can = [], shared = (f) => f }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, PermissionFlagsBits: P } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  // The server the ban is in: the one of the invitation, or the main one for an appeal written on the panel.
  const bannedFrom = (a) => client.guilds.cache.get(a?.ban_guild || config.mainGuild);
  const invited = new Map(); // "server:person" -> when, so that one ban writes to them once
  const closing = new Set(); // appeals being decided
  const clean = (s) => String(s).replace(/```/g, "'''");
  const votes = (id) => Object.fromEntries(db.all('SELECT vote, COUNT(*) AS n FROM appeal_votes WHERE appeal_id = ? GROUP BY vote', id).map((r) => [r.vote, r.n]));

  const render = shared((a) => {
    const v = votes(a.id);
    const status = { open: `🟡 ${T('Waiting', 'En attente')}`, accepted: `🟢 ${T('Accepted, unbanned', 'Accepté, débanni')}`, mistake: `🟢 ${T('The ban was a mistake, unbanned', 'Le ban était une erreur, débanni')}`, denied: `🔴 ${T('Denied', 'Refusé')}` }[a.status];
    const good = ['accepted', 'mistake'].includes(a.status);
    return v2.msg(v2.card({ color: good ? 0x23a559 : a.status === 'denied' ? 0xf23f43 : 0xf0b232, parts: [
      v2.text(`## ⚖️ ${T('Ban appeal', 'Appel de bannissement')} #${a.id}\n<@${a.user_id}> (\`${a.user_id}\`)\n**${T('Ban reason', 'Raison du ban')}:** ${a.ban_reason || '—'}`),
      v2.text(`\`\`\`\n${clean(a.text)}\n\`\`\``),
      v2.text(`${status} · ✅ ${v.yes ?? 0} · ❌ ${v.no ?? 0}${a.status === 'open' && a.decide_at ? `\n${T('The vote closes', 'Le vote se termine')} <t:${a.decide_at}:R>. ${T('A tie keeps the ban.', 'Une égalité garde le ban.')}` : ''}`),
      a.status === 'open' ? v2.row(v2.button(`appeals:vote:${a.id}:yes`, T('Unban', 'Débannir'), 'success'), v2.button(`appeals:vote:${a.id}:no`, T('Keep the ban', 'Garder le ban'), 'danger'), v2.button(`appeals:mistake:${a.id}`, T('It was a mistake', "C'était une erreur"), 'secondary', '🔓')) : null,
    ] }));
  });

  // Ends an appeal: lifts the ban, tells the person, updates the card. False when someone else was faster.
  const decide = shared(async (a, status) => {
    if (closing.has(a.id)) return false;
    closing.add(a.id);
    try {
      const server = bannedFrom(a);
      if (status !== 'denied') {
        if (!server) throw new Error(T('The server of the ban is not reachable.', 'Le serveur du ban est inaccessible.'));
        await server.bans.remove(a.user_id, `${T('Appeal accepted', 'Appel accepté')} #${a.id}`).catch((e) => { if (e.code !== 10026) throw e; });
      }
      if (!db.run("UPDATE appeals SET status = ?, decided_at = ? WHERE id = ? AND status = 'open'", status, now(), a.id).changes) return false;
      Object.assign(a, { status });
      const user = await client.users.fetch(a.user_id).catch(() => null);
      const name = server?.name ?? '';
      await user?.send(status === 'denied' ? `❌ ${T('Your appeal was denied:', 'Ton appel est refusé :')} **${name}**` : `✅ ${T('Your appeal was accepted. You can join again:', 'Ton appel est accepté. Tu peux revenir :')} **${name}**`).catch(() => {});
      return true;
    } finally { closing.delete(a.id); }
  });
  const redraw = async (a) => { const ch = a.message_id && client.guilds.cache.get(a.guild_id)?.channels.cache.get(a.channel_id); await ch?.messages.edit(a.message_id, render(a)).catch(() => {}); };

  // An appeal from the panel or from a private message: `guildId` is where the staff reads it, `from` where the ban is.
  async function appeal(i, cfg, what, guildId, from) {
    const no = (text) => i.reply({ content: text, flags: i.guildId ? 64 : undefined });
    if (!cfg.staffChannel) return no(T('Appeals are closed.', 'Les appels sont fermés.'));
    const last = db.get('SELECT status, decided_at FROM appeals WHERE user_id = ? AND ban_guild IS ? ORDER BY id DESC LIMIT 1', i.user.id, from);
    if (last?.status === 'open') return no(T('Your appeal is already with the staff.', "Ton appel est déjà entre les mains de l'équipe."));
    const until = (last?.status === 'denied' ? last.decided_at : 0) + cfg.waitDays * 86400;
    if (last?.status === 'denied' && until > now()) return no(`${T('You can appeal again', 'Tu pourras refaire appel')} <t:${until}:R>.`);
    if (what === 'open') {
      const box = (id, label, min) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label.slice(0, 45)).setStyle(TextInputStyle.Paragraph).setMinLength(min).setMaxLength(1000).setRequired(true));
      return i.showModal(new ModalBuilder().setCustomId(from ? `appeals:dm:${from}:form` : 'appeals:form').setTitle(T('Ban appeal', 'Appel de bannissement')).addComponents(
        box('text', T('What happened, and why unban you?', "Que s'est-il passé, pourquoi te débannir ?"), 30), box('change', T('What will you do differently?', 'Que feras-tu différemment ?'), 10)));
    }
    await i.deferReply({ flags: i.guildId ? 64 : undefined });
    const ban = await bannedFrom({ ban_guild: from })?.bans.fetch({ user: i.user.id, force: true }).catch(() => null);
    if (!ban) return i.editReply(from ? T('You are not banned anymore.', "Tu n'es plus banni.") : T('You are not banned from the main server.', "Tu n'es pas banni du serveur principal."));
    const words = [i.fields.getTextInputValue('text'), i.fields.getTextInputValue('change')].join('\n\n');
    const row = Number(db.run('INSERT INTO appeals (guild_id, user_id, text, ban_reason, created_at, ban_guild, decide_at) VALUES (?, ?, ?, ?, ?, ?, ?)', guildId, i.user.id, words, (ban.reason ?? '').slice(0, 300), now(), from, cfg.voteHours ? now() + cfg.voteHours * 3600 : null).lastInsertRowid);
    const sent = await send(guildId, cfg.staffChannel, render(db.get('SELECT * FROM appeals WHERE id = ?', row)));
    if (!sent) { db.run('DELETE FROM appeals WHERE id = ?', row); return i.editReply(T('The staff channel is not reachable. Tell an admin.', "Le salon du staff est inaccessible. Avise un admin.")); }
    db.run('UPDATE appeals SET channel_id = ?, message_id = ? WHERE id = ?', cfg.staffChannel, sent.id, row);
    return i.editReply(`✅ ${T('Your appeal was sent to the staff.', "Ton appel a été envoyé à l'équipe.")}`);
  }

  // Bots can only write to people who share a server with them, so /ban writes first. After a ban made elsewhere it
  // works only if they are in another server of the bot.
  const invite = shared(async (cfg, guild, user, reason) => {
    const key = `${guild.id}:${user.id}`;
    if (!cfg.invite || !cfg.staffChannel || user.bot || Date.now() - (invited.get(key) ?? 0) < 60_000) return;
    // A whole wave of raiders is not written to: Discord would block the bot for it.
    if ([...invited].filter(([k, at]) => k.startsWith(guild.id) && Date.now() - at < 60_000).length >= 10) return;
    if (invited.size > 500) invited.clear();
    invited.set(key, Date.now());
    await user.send(v2.msg(v2.card({ color: 0xf0b232, parts: [
      v2.text(`## ⚖️ ${T('You can appeal your ban', 'Tu peux contester ton bannissement')}\n**${guild.name}**\n**${T('Reason', 'Raison')}** ${reason || '—'}\n${T('Explain what happened. The staff reads every appeal.', "Explique ce qui s'est passé. L'équipe lit chaque appel.")}`),
      v2.row(v2.button(`appeals:dm:${guild.id}:open`, T('Write an appeal', 'Écrire un appel'), 'primary', '✍️')),
    ] }))).catch(() => {});
  });
  const canDm = can.includes('dm') && can.includes('beforeBan');

  return {
    memberLanguage: true,
    schema: z.object({
      staffChannel: snowflake.nullable().default(null),
      voterRoles: z.array(snowflake).max(10).default([]),
      votesNeeded: z.number().int().min(1).max(25).default(2),
      voteHours: z.number().int().min(0).max(168).default(0),
      ...(canDm ? { invite: z.boolean().default(false) } : {}),
      waitDays: z.number().int().min(0).max(365).default(30),
      intro: z.string().max(1000).default(() => tr({ en: 'Banned from our server? Explain what happened. The staff reads every appeal.' })),
    }),
    fields: [
      { key: 'staffChannel', type: 'channel', label: { en: 'Staff channel that receives the appeals', fr: "Salon du staff qui reçoit les appels" } },
      { key: 'voterRoles', type: 'roles', label: { en: 'Roles that decide', fr: 'Rôles qui décident' }, help: { en: 'Nobody chosen: everyone who can ban.', fr: 'Aucun choisi : tous ceux qui peuvent bannir.' } },
      { key: 'votesNeeded', type: 'number', label: { en: 'Votes needed for a decision', fr: 'Votes requis pour décider' }, help: { en: 'Used when there is no time limit below.', fr: "Utilisé quand il n'y a pas de durée ci-dessous." } },
      { key: 'voteHours', type: 'number', unit: 'h', label: { en: 'Length of the vote (0 = until enough votes)', fr: "Durée du vote (0 = jusqu'à assez de votes)" }, help: { en: 'The majority decides when the time is up. A tie keeps the ban.', fr: 'La majorité décide à la fin. Une égalité garde le ban.' } },
      ...(canDm ? [{ key: 'invite', type: 'bool', label: { en: 'Offer an appeal by private message to people who get banned', fr: 'Proposer un appel en message privé aux personnes bannies' }, help: { en: 'They answer from the message, no second server needed. Works with /ban. After a ban made in the menus of Discord, only people who share another server with the bot get it.', fr: "Elles répondent depuis le message, sans deuxième serveur. Fonctionne avec /ban. Après un ban fait dans les menus de Discord, seules les personnes qui partagent un autre serveur avec le bot le reçoivent." } }] : []),
      { key: 'waitDays', type: 'number', label: { en: 'Days before a new appeal after a refusal', fr: "Jours avant un nouvel appel après un refus" } },
      { key: 'intro', type: 'textarea', label: { en: 'Text of the panel', fr: 'Texte du panneau' } },
    ],
    actions: [{
      key: 'panel', channel: true, preview: true,
      label: { en: 'Post the appeal panel', fr: "Publier le panneau d'appel" },
      help: { en: 'Banned people cannot see your main server: turn this module on in an extra server (EXTRA_GUILD_IDS) open to them.', fr: "Les personnes bannies ne voient pas ton serveur principal : active ce module dans un serveur additionnel (EXTRA_GUILD_IDS) qui leur est ouvert." },
      async run({ cfg, publish }) { await publish(v2.msg(v2.card({ color: 0xf0b232, parts: [v2.text(`## ⚖️ ${T('Ban appeals', 'Appels de bannissement')}\n${cfg.intro}`), v2.row(v2.button('appeals:open', T('Write an appeal', 'Écrire un appel'), 'primary', '✍️'))] }))); },
    }],
    userData: [
      { table: 'appeals', column: 'user_id', label: { en: 'Ban appeals you wrote', fr: 'Appels de bannissement que tu as écrits' } },
      { table: 'appeal_votes', column: 'user_id', onDelete: 'anonymize', label: { en: 'Your votes on appeals', fr: 'Tes votes sur les appels' } },
    ],
    tables: ['appeals', 'appeal_votes'],
    migrations: [`CREATE TABLE appeals (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, text TEXT NOT NULL, ban_reason TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL, decided_at INTEGER);
      CREATE TABLE appeal_votes (id INTEGER PRIMARY KEY, appeal_id INTEGER NOT NULL, user_id TEXT NOT NULL, vote TEXT NOT NULL);
      CREATE INDEX appeal_votes_who ON appeal_votes (appeal_id, user_id);`,
    `ALTER TABLE appeals ADD COLUMN ban_guild TEXT;
      ALTER TABLE appeals ADD COLUMN decide_at INTEGER;
      ALTER TABLE appeals ADD COLUMN channel_id TEXT;
      ALTER TABLE appeals ADD COLUMN message_id TEXT;`],
    beforeBan: ({ cfg }, guild, user, reason) => invite(cfg, guild, user, reason),
    events: { guildBanAdd: ({ cfg }, ban) => invite(cfg, ban.guild, ban.user, ban.reason) },
    direct: (i, { cfg, args: [what], guildId }) => (['open', 'form'].includes(what) ? appeal(i, cfg, what, guildId, guildId) : undefined),
    jobs: [{
      every: 5 * 60_000,
      async run({ guildId }) {
        for (const a of db.all("SELECT * FROM appeals WHERE guild_id = ? AND status = 'open' AND decide_at <= ?", guildId, now())) {
          const v = votes(a.id);
          // One that fails must not hold back the others: it is tried again next time.
          try { if (await decide(a, (v.yes ?? 0) > (v.no ?? 0) ? 'accepted' : 'denied')) await redraw(a); } catch (e) { console.warn(`[appeals] #${a.id}: ${e.message}`); }
        }
      },
    }],
    async interactions(i, { cfg, args: [what, id, vote] }) {
      const no = (text) => i.reply({ content: text, flags: 64 });
      if (what === 'open' || what === 'form') return appeal(i, cfg, what, i.guildId, null);
      const mistake = what === 'mistake';
      if (!mistake && (what !== 'vote' || !['yes', 'no'].includes(vote))) return;
      const banner = i.member.permissions.has(P.BanMembers);
      if (mistake ? !banner : cfg.voterRoles.length ? !cfg.voterRoles.some((r) => i.member.roles.cache.has(r)) : !banner) return no(mistake ? T('Only people who can ban may do that.', 'Seules les personnes qui peuvent bannir peuvent faire ça.') : T('You cannot vote on appeals.', 'Tu ne peux pas voter sur les appels.'));
      const a = db.get('SELECT * FROM appeals WHERE id = ? AND guild_id = ?', Number(id), i.guildId);
      if (!a || a.status !== 'open') return no(T('This appeal is closed.', 'Cet appel est fermé.'));
      let end = mistake ? 'mistake' : null;
      if (!mistake) {
        db.tx(() => {
          // The same button again takes the vote back.
          const mine = db.get('SELECT vote FROM appeal_votes WHERE appeal_id = ? AND user_id = ?', a.id, i.user.id)?.vote;
          db.run('DELETE FROM appeal_votes WHERE appeal_id = ? AND user_id = ?', a.id, i.user.id);
          if (mine !== vote) db.run('INSERT INTO appeal_votes (appeal_id, user_id, vote) VALUES (?, ?, ?)', a.id, i.user.id, vote);
        });
        if (!a.decide_at && (votes(a.id)[vote] ?? 0) >= cfg.votesNeeded) end = vote === 'yes' ? 'accepted' : 'denied';
      }
      if (!end) return i.update(render(a));
      // Lifting a ban and writing to the person can take longer than the three seconds of a button.
      await i.deferUpdate();
      if (await decide(a, end)) await i.editReply(render(a));
    },
  };
};
