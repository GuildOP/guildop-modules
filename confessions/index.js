export default ({ z, discord, db, tr, v2, send, shared = (f) => f }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const last = new Map(); // user -> time of the last one, in memory only

  // The author is never written to the database. With the staff log on, the staff sees the name in Discord,
  // and the member is told so before writing.
  const warning = (cfg) => (cfg.staffLog ? T('⚠️ Hidden from members, but the staff can see who wrote it.', "⚠️ Caché aux membres, mais l'équipe peut voir qui l'a écrit.") : T('Anonymous: the author is not recorded anywhere.', "Anonyme : l'auteur n'est enregistré nulle part."));
  const buttons = shared(() => v2.row(v2.button('confessions:write', T('Confess', 'Se confesser'), 'primary', '🤫'), v2.button('confessions:report', T('Report', 'Signaler'), 'secondary', '🚩')));

  return {
    memberLanguage: true,
    schema: z.object({
      channel: snowflake.nullable().default(null),
      staffChannel: snowflake.nullable().default(null),
      staffLog: z.boolean().default(false),
      cooldown: z.number().int().min(0).max(1440).default(5),
      blocked: z.string().max(4000).default(''),
      color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#8b5cf6'),
    }),
    fields: [
      { key: 'channel', type: 'channel', label: { en: 'Confessions channel', fr: 'Salon des confessions' } },
      { key: 'staffChannel', type: 'channel', label: { en: 'Staff channel (reports, and the log below)', fr: 'Salon du staff (signalements, et le journal ci-dessous)' } },
      { key: 'staffLog', type: 'bool', label: { en: 'Tell the staff who wrote each confession (members are warned)', fr: "Dire à l'équipe qui a écrit chaque confession (les membres sont avertis)" } },
      { key: 'cooldown', type: 'number', label: { en: 'Minutes between two confessions', fr: 'Minutes entre deux confessions' } },
      { key: 'blocked', type: 'textarea', label: { en: 'Refused words, one per line', fr: 'Mots refusés, un par ligne' } },
      { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
    ],
    actions: [{
      key: 'panel', channel: true, preview: true, label: { en: 'Post the confession panel', fr: 'Publier le panneau de confession' },
      async run({ cfg, publish }) { await publish(v2.msg(v2.card({ color: v2.hex(cfg.color), parts: [v2.text(`## 🤫 Confessions\n${warning(cfg)}`), v2.row(v2.button('confessions:write', T('Confess', 'Se confesser'), 'primary', '🤫'))] }))); },
    }],
    tables: ['confessions'],
    migrations: ['CREATE TABLE confessions (guild_id TEXT PRIMARY KEY, n INTEGER NOT NULL);'],
    async interactions(i, { cfg, args: [what] }) {
      const no = (text) => i.reply({ content: text, flags: 64 });
      if (what === 'report') {
        const sent = await send(i.guildId, cfg.staffChannel, { content: `🚩 ${i.user} ${shared(() => T('reports', 'signale'))()} ${i.message.url}`, allowedMentions: { parse: [] } });
        return no(sent ? `✅ ${T('Reported to the staff.', "Signalé à l'équipe.")}` : T('The staff has not set up reports.', "L'équipe n'a pas configuré les signalements."));
      }
      const wait = (last.get(i.user.id) ?? 0) + cfg.cooldown * 60_000;
      if (wait > Date.now()) return no(`⏳ <t:${Math.ceil(wait / 1000)}:R>`);
      if (what === 'write') {
        return i.showModal(new ModalBuilder().setCustomId('confessions:form').setTitle('Confession').addComponents(new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('text').setLabel((cfg.staffLog ? T('The staff can see who wrote this', "L'équipe peut voir qui a écrit") : T('Nobody will know it is you', 'Personne ne saura que c\'est toi')).slice(0, 45)).setStyle(TextInputStyle.Paragraph).setMinLength(5).setMaxLength(1800).setRequired(true))));
      }
      if (what !== 'form') return;
      const text = i.fields.getTextInputValue('text').trim();
      const low = text.toLowerCase();
      if (cfg.blocked.split('\n').map((w) => w.trim().toLowerCase()).filter(Boolean).some((w) => low.includes(w))) return no(T('This text has a word that is not allowed here.', 'Ce texte contient un mot interdit ici.'));
      const n = db.get('INSERT INTO confessions (guild_id, n) VALUES (?, 1) ON CONFLICT(guild_id) DO UPDATE SET n = n + 1 RETURNING n', i.guildId).n;
      const sent = await send(i.guildId, cfg.channel, v2.msg(v2.card({ color: v2.hex(cfg.color), parts: [v2.text(`### 🤫 Confession #${n}\n${text}`), buttons()] })));
      if (!sent) return no(T('The confessions channel is not set.', "Le salon des confessions n'est pas configuré."));
      last.set(i.user.id, Date.now());
      if (last.size > 5000) last.clear();
      if (cfg.staffLog) await send(i.guildId, cfg.staffChannel, { content: `🤫 #${n} · ${i.user} · ${sent.url}`, allowedMentions: { parse: [] } });
      await no(`✅ #${n}`);
    },
  };
};
