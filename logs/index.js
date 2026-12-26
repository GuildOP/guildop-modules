export default ({ fill, z, discord, tr }) => {
  const T = (en, fr) => tr({ en, fr });
  const { EmbedBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const clip = (s, n = 1000) => (s && s.length > n ? `${s.slice(0, n)}…` : s || '—');

  async function post(cfg, guild, embed) {
    const ch = cfg.channel && guild.channels.cache.get(cfg.channel);
    if (ch?.isTextBased()) await ch.send({ embeds: [embed.setTimestamp()], allowedMentions: { parse: [] } });
  }
  const user = (u) => (u ? `${u.username} (<@${u.id}>)` : '—');
  const on = (cfg, key) => cfg.channel && cfg[key];

  return {
    schema: z.object({
      channel: snowflake.nullable().default(null),
      voice: z.boolean().default(false), bans: z.boolean().default(true), threads: z.boolean().default(false), ignoredChannels: z.array(snowflake).max(25).default([]),
      messages: z.boolean().default(true), members: z.boolean().default(true), roles: z.boolean().default(true), channels: z.boolean().default(true),
    }),
    fields: [
      { key: 'channel', type: 'channel', label: { en: 'Log channel (keep it private)', fr: 'Salon des journaux (garde-le privé)' } },
      { key: 'messages', type: 'bool', label: { en: 'Deleted and edited messages', fr: 'Messages supprimés et modifiés' } },
      { key: 'members', type: 'bool', label: { en: 'Members joining, leaving, nickname and role changes', fr: 'Arrivées, départs, pseudos et rôles des membres' } },
      { key: 'bans', type: 'bool', label: { en: 'Bans and unbans', fr: 'Bannissements et débannissements' } },
      { key: 'voice', type: 'bool', label: { en: 'Voice channel joins, leaves and moves', fr: 'Arrivées, départs et déplacements en vocal' } },
      { key: 'threads', type: 'bool', label: { en: 'Threads created or deleted', fr: 'Fils créés ou supprimés' } },
      { key: 'ignoredChannels', type: 'channels', label: { en: 'Channels that are never logged', fr: 'Salons jamais journalisés' } },
      { key: 'roles', type: 'bool', label: { en: 'Roles created or deleted', fr: 'Rôles créés ou supprimés' } },
      { key: 'channels', type: 'bool', label: { en: 'Channels created or deleted', fr: 'Salons créés ou supprimés' } },
    ],
    events: {
      async messageDelete({ cfg }, m) {
        if (!on(cfg, 'messages') || m.channelId === cfg.channel || m.author?.bot || cfg.ignoredChannels.includes(m.channelId)) return;
        const e = new EmbedBuilder().setColor(0xf23f43).setTitle(tr({ en: 'Message deleted', fr: 'Message supprimé' }))
          .addFields({ name: tr({ en: 'Author', fr: 'Auteur' }), value: user(m.author), inline: true }, { name: tr({ en: 'Channel', fr: 'Salon' }), value: `<#${m.channelId}>`, inline: true }, { name: tr({ en: 'Content', fr: 'Contenu' }), value: clip(m.content) });
        await post(cfg, m.guild, e);
      },
      async messageUpdate({ cfg }, before, after) {
        if (!on(cfg, 'messages') || after.channelId === cfg.channel || cfg.ignoredChannels.includes(after.channelId) || after.author?.bot || before.content === after.content || !before.content) return;
        const e = new EmbedBuilder().setColor(0xf0b232).setTitle(tr({ en: 'Message edited', fr: 'Message modifié' }))
          .addFields({ name: tr({ en: 'Author', fr: 'Auteur' }), value: user(after.author), inline: true }, { name: tr({ en: 'Channel', fr: 'Salon' }), value: `${after.url}`, inline: true },
            { name: tr({ en: 'Before', fr: 'Avant' }), value: clip(before.content) }, { name: tr({ en: 'After', fr: 'Après' }), value: clip(after.content) });
        await post(cfg, after.guild, e);
      },
      async guildMemberAdd({ cfg }, m) {
        if (!on(cfg, 'members')) return;
        await post(cfg, m.guild, new EmbedBuilder().setColor(0x23a559).setTitle(tr({ en: 'Member joined', fr: 'Membre arrivé' })).setDescription(user(m.user)).addFields({ name: tr({ en: 'Account created', fr: 'Compte créé' }), value: `<t:${Math.floor(m.user.createdTimestamp / 1000)}:R>` }));
      },
      async guildMemberRemove({ cfg }, m) {
        if (!on(cfg, 'members')) return;
        await post(cfg, m.guild, new EmbedBuilder().setColor(0x80848e).setTitle(tr({ en: 'Member left', fr: 'Membre parti' })).setDescription(user(m.user)));
      },
      async guildMemberUpdate({ cfg }, before, after) {
        if (!on(cfg, 'members') || before.partial) return;
        const changes = [];
        if (before.nickname !== after.nickname) changes.push({ name: tr({ en: 'Nickname', fr: 'Pseudo' }), value: `${before.nickname ?? '—'} → ${after.nickname ?? '—'}` });
        const added = after.roles.cache.filter((r) => !before.roles.cache.has(r.id));
        const removed = before.roles.cache.filter((r) => !after.roles.cache.has(r.id));
        if (added.size) changes.push({ name: tr({ en: 'Roles added', fr: 'Rôles ajoutés' }), value: added.map((r) => `<@&${r.id}>`).join(' ') });
        if (removed.size) changes.push({ name: tr({ en: 'Roles removed', fr: 'Rôles retirés' }), value: removed.map((r) => `<@&${r.id}>`).join(' ') });
        if (changes.length) await post(cfg, after.guild, new EmbedBuilder().setColor(0x5865f2).setTitle(tr({ en: 'Member updated', fr: 'Membre modifié' })).setDescription(user(after.user)).addFields(changes));
      },
      async guildBanAdd({ cfg }, b) { if (on(cfg, 'bans')) await post(cfg, b.guild, new EmbedBuilder().setColor(0xf23f43).setTitle(tr({ en: 'Member banned', fr: 'Membre banni' })).setDescription(user(b.user)).addFields({ name: tr({ en: 'Reason', fr: 'Raison' }), value: clip(b.reason) })); },
      async guildBanRemove({ cfg }, b) { if (on(cfg, 'bans')) await post(cfg, b.guild, new EmbedBuilder().setColor(0x23a559).setTitle(tr({ en: 'Member unbanned', fr: 'Membre débanni' })).setDescription(user(b.user))); },
      async voiceStateUpdate({ cfg }, a, b) {
        if (!on(cfg, 'voice') || a.channelId === b.channelId || !b.member || b.member.user.bot) return;
        const text = !a.channelId ? fill(T('joined <#{channel}>', 'a rejoint <#{channel}>'), { channel: b.channelId }) : !b.channelId ? fill(T('left <#{channel}>', 'a quitté <#{channel}>'), { channel: a.channelId }) : fill(T('moved <#{channel}> → <#{channel2}>', 'déplacé <#{channel}> → <#{channel2}>'), { channel: a.channelId, channel2: b.channelId });
        await post(cfg, b.guild, new EmbedBuilder().setColor(0x5865f2).setTitle(tr({ en: 'Voice', fr: 'Vocal' })).setDescription(`${user(b.member.user)} ${text}`));
      },
      async threadCreate({ cfg }, t) { if (on(cfg, 'threads') && t.guild) await post(cfg, t.guild, new EmbedBuilder().setColor(0x23a559).setTitle(tr({ en: 'Thread created', fr: 'Fil créé' })).setDescription(`<#${t.id}> (${t.name})`)); },
      async threadDelete({ cfg }, t) { if (on(cfg, 'threads') && t.guild) await post(cfg, t.guild, new EmbedBuilder().setColor(0xf23f43).setTitle(tr({ en: 'Thread deleted', fr: 'Fil supprimé' })).setDescription(t.name)); },
      async roleCreate({ cfg }, r) { if (on(cfg, 'roles')) await post(cfg, r.guild, new EmbedBuilder().setColor(0x23a559).setTitle(tr({ en: 'Role created', fr: 'Rôle créé' })).setDescription(`<@&${r.id}> (${r.name})`)); },
      async roleDelete({ cfg }, r) { if (on(cfg, 'roles')) await post(cfg, r.guild, new EmbedBuilder().setColor(0xf23f43).setTitle(tr({ en: 'Role deleted', fr: 'Rôle supprimé' })).setDescription(r.name)); },
      async channelCreate({ cfg }, c) { if (on(cfg, 'channels') && c.guild) await post(cfg, c.guild, new EmbedBuilder().setColor(0x23a559).setTitle(tr({ en: 'Channel created', fr: 'Salon créé' })).setDescription(`<#${c.id}> (${c.name})`)); },
      async channelDelete({ cfg }, c) { if (on(cfg, 'channels') && c.guild && c.id !== cfg.channel) await post(cfg, c.guild, new EmbedBuilder().setColor(0xf23f43).setTitle(tr({ en: 'Channel deleted', fr: 'Salon supprimé' })).setDescription(c.name)); },
    },
  };
};
