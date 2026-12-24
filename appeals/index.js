export default ({ z, discord, client, db, tr, now, v2, send, config }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const main = () => client.guilds.cache.get(config.mainGuild);
  const clean = (s) => String(s).replace(/```/g, "'''");
  const votes = (id) => Object.fromEntries(db.all('SELECT vote, COUNT(*) AS n FROM appeal_votes WHERE appeal_id = ? GROUP BY vote', id).map((r) => [r.vote, r.n]));

  function render(a) {
    const v = votes(a.id);
    const status = { open: `🟡 ${T('Waiting', 'En attente')}`, accepted: `🟢 ${T('Accepted, unbanned', 'Accepté, débanni')}`, denied: `🔴 ${T('Denied', 'Refusé')}` }[a.status];
    return v2.msg(v2.card({ color: a.status === 'accepted' ? 0x23a559 : a.status === 'denied' ? 0xf23f43 : 0xf0b232, parts: [
      v2.text(`## ⚖️ ${T('Ban appeal', 'Appel de bannissement')} #${a.id}\n<@${a.user_id}> (\`${a.user_id}\`)\n**${T('Ban reason', 'Raison du ban')}:** ${a.ban_reason || '—'}`),
      v2.text(`\`\`\`\n${clean(a.text)}\n\`\`\``),
      v2.text(`${status} · ✅ ${v.yes ?? 0} · ❌ ${v.no ?? 0}`),
      a.status === 'open' ? v2.row(v2.button(`appeals:vote:${a.id}:yes`, T('Unban', 'Débannir'), 'success'), v2.button(`appeals:vote:${a.id}:no`, T('Keep the ban', 'Garder le ban'), 'danger')) : null,
    ] }));
  }

  return {
    schema: z.object({
      staffChannel: snowflake.nullable().default(null),
      voterRoles: z.array(snowflake).max(10).default([]),
      votesNeeded: z.number().int().min(1).max(25).default(2),
      waitDays: z.number().int().min(0).max(365).default(30),
      intro: z.string().max(1000).default('Banned from our server? Explain what happened. The staff reads every appeal.'),
    }),
    fields: [
      { key: 'staffChannel', type: 'channel', label: { en: 'Staff channel that receives the appeals', fr: "Salon du staff qui reçoit les appels" } },
      { key: 'voterRoles', type: 'roles', label: { en: 'Roles that decide', fr: 'Rôles qui décident' } },
      { key: 'votesNeeded', type: 'number', label: { en: 'Votes needed for a decision', fr: 'Votes requis pour décider' } },
      { key: 'waitDays', type: 'number', label: { en: 'Days before a new appeal after a refusal', fr: "Jours avant un nouvel appel après un refus" } },
      { key: 'intro', type: 'textarea', label: { en: 'Text of the panel', fr: 'Texte du panneau' } },
    ],
    actions: [{
      key: 'panel', channel: true,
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
      CREATE INDEX appeal_votes_who ON appeal_votes (appeal_id, user_id);`],
    async interactions(i, { cfg, args: [what, id, vote] }) {
      const no = (text) => i.reply({ content: text, flags: 64 });
      if (what === 'open' || what === 'form') {
        if (!cfg.staffChannel) return no(T('Appeals are closed.', 'Les appels sont fermés.'));
        const last = db.get('SELECT status, decided_at FROM appeals WHERE user_id = ? ORDER BY id DESC LIMIT 1', i.user.id);
        if (last?.status === 'open') return no(T('Your appeal is already with the staff.', "Ton appel est déjà entre les mains de l'équipe."));
        const until = (last?.status === 'denied' ? last.decided_at : 0) + cfg.waitDays * 86400;
        if (last?.status === 'denied' && until > now()) return no(`${T('You can appeal again', 'Tu pourras refaire appel')} <t:${until}:R>.`);
        if (what === 'open') {
          return i.showModal(new ModalBuilder().setCustomId('appeals:form').setTitle(T('Ban appeal', 'Appel de bannissement')).addComponents(new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('text').setLabel(T('What happened, and why unban you?', "Que s'est-il passé, pourquoi te débannir ?").slice(0, 45)).setStyle(TextInputStyle.Paragraph).setMinLength(30).setMaxLength(1500).setRequired(true))));
        }
        await i.deferReply({ flags: 64 });
        const ban = await main()?.bans.fetch({ user: i.user.id, force: true }).catch(() => null);
        if (!ban) return i.editReply(T('You are not banned from the main server.', "Tu n'es pas banni du serveur principal."));
        const row = Number(db.run('INSERT INTO appeals (guild_id, user_id, text, ban_reason, created_at) VALUES (?, ?, ?, ?, ?)', i.guildId, i.user.id, i.fields.getTextInputValue('text'), (ban.reason ?? '').slice(0, 300), now()).lastInsertRowid);
        const sent = await send(i.guildId, cfg.staffChannel, render(db.get('SELECT * FROM appeals WHERE id = ?', row)));
        if (!sent) { db.run('DELETE FROM appeals WHERE id = ?', row); return i.editReply(T('The staff channel is not reachable. Tell an admin.', "Le salon du staff est inaccessible. Avise un admin.")); }
        return i.editReply(`✅ ${T('Your appeal was sent to the staff.', "Ton appel a été envoyé à l'équipe.")}`);
      }
      if (what !== 'vote' || !['yes', 'no'].includes(vote)) return;
      if (!cfg.voterRoles.some((r) => i.member.roles.cache.has(r))) return no(T('You cannot vote on appeals.', 'Tu ne peux pas voter sur les appels.'));
      const a = db.get('SELECT * FROM appeals WHERE id = ? AND guild_id = ?', Number(id), i.guildId);
      if (!a || a.status !== 'open') return no(T('This appeal is closed.', 'Cet appel est fermé.'));
      db.tx(() => {
        db.run('DELETE FROM appeal_votes WHERE appeal_id = ? AND user_id = ?', a.id, i.user.id);
        db.run('INSERT INTO appeal_votes (appeal_id, user_id, vote) VALUES (?, ?, ?)', a.id, i.user.id, vote);
      });
      if ((votes(a.id)[vote] ?? 0) >= cfg.votesNeeded) {
        if (vote === 'yes') await main().bans.remove(a.user_id, `${T('Appeal accepted', 'Appel accepté')} #${a.id}`).catch((e) => { if (e.code !== 10026) throw e; });
        a.status = vote === 'yes' ? 'accepted' : 'denied';
        db.run('UPDATE appeals SET status = ?, decided_at = ? WHERE id = ?', a.status, now(), a.id);
        const user = await client.users.fetch(a.user_id).catch(() => null);
        await user?.send(a.status === 'accepted' ? `✅ ${T('Your appeal was accepted. You can join again:', 'Ton appel est accepté. Tu peux revenir :')} **${main().name}**` : `❌ ${T('Your appeal was denied:', 'Ton appel est refusé :')} **${main().name}**`).catch(() => {});
      }
      await i.update(render(a));
    },
  };
};
