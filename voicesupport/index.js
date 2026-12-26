export default ({ z, discord, tr, v2, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { ChannelType, PermissionFlagsBits: P } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const calls = new Map(); // member waiting -> the alert message
  const muted = new Set(); // members deafened by the waiting room

  const card = (m, text, button) => v2.msg(v2.card({ color: button ? 0xf0b232 : 0x4e5058, parts: [v2.section(`### 🎧 ${m} ${T('waits for support', 'attend du soutien')}\n${text}`, v2.thumb(m.displayAvatarURL({ size: 128 }), T('Avatar', 'Photo de profil'))), button ? v2.row(button) : null] }));
  const close = async (m, text) => { const msg = calls.get(m.id); calls.delete(m.id); await msg?.edit(card(m, text)).catch(() => {}); };

  return {
    schema: z.object({
      waiting: snowflake.nullable().default(null), rooms: z.array(snowflake).max(10).default([]), staffChannel: snowflake.nullable().default(null),
      staffRoles: z.array(snowflake).max(10).default([]), ping: z.boolean().default(true), deafen: z.boolean().default(true),
    }),
    fields: [
      { key: 'waiting', type: 'voice', label: { en: 'Waiting room', fr: "Salle d'attente" } },
      { key: 'rooms', type: 'voices', label: { en: 'Support rooms', fr: 'Salles de soutien' } },
      { key: 'staffChannel', type: 'channel', label: { en: 'Staff channel for the calls', fr: "Salon du staff pour les appels" } },
      { key: 'staffRoles', type: 'roles', label: { en: 'Support staff roles', fr: "Rôles de l'équipe de soutien" } },
      { key: 'ping', type: 'bool', label: { en: 'Ping those roles', fr: 'Mentionner ces rôles' } },
      { key: 'deafen', type: 'bool', label: { en: 'People waiting cannot hear each other', fr: "Les personnes en attente ne s'entendent pas" } },
    ],
    actions: [{
      key: 'create', label: { en: 'Create the waiting room and the support rooms', fr: "Créer la salle d'attente et les salles de soutien" }, help: { en: 'Pick the staff roles and save first. Then pick the new channels below and save again.', fr: "Choisis d'abord les rôles du staff et enregistre. Choisis ensuite les nouveaux salons plus bas et enregistre de nouveau." },
      fields: [{ key: 'count', type: 'number', default: 2, label: { en: 'Number of support rooms (1 to 10)', fr: 'Nombre de salles de soutien (1 à 10)' } }],
      async run({ cfg, guild, body }) {
        const n = z.coerce.number().int().min(1).max(10).default(2).parse(body.count);
        const me = { id: guild.members.me.id, allow: [P.ViewChannel, P.Connect, P.MoveMembers, P.ManageChannels] };
        const staff = cfg.staffRoles.filter((r) => guild.roles.cache.has(r)).map((id) => ({ id, allow: [P.ViewChannel, P.Connect, P.MoveMembers] }));
        const cat = await guild.channels.create({ name: T('🎧 SUPPORT', '🎧 SOUTIEN'), type: ChannelType.GuildCategory });
        await guild.channels.create({ name: T('🔊┆Waiting room', '🔊┆Salle d\'attente'), type: ChannelType.GuildVoice, parent: cat.id, permissionOverwrites: [me, { id: guild.roles.everyone.id, allow: [P.ViewChannel, P.Connect], deny: [P.Speak] }] });
        for (let k = 1; k <= n; k++) await guild.channels.create({ name: `🔊┆${T('Support', 'Soutien')} ${k}`, type: ChannelType.GuildVoice, parent: cat.id, permissionOverwrites: [me, { id: guild.roles.everyone.id, allow: [P.ViewChannel], deny: [P.Connect] }, ...staff] });
      },
    }],
    events: {
      async voiceStateUpdate({ cfg, guildId }, before, after) {
        const m = after.member;
        if (!cfg.waiting || !m || m.user.bot || before.channelId === after.channelId) return;
        const staff = cfg.staffRoles.some((r) => m.roles.cache.has(r));
        if (after.channelId === cfg.waiting && !staff) {
          if (cfg.deafen && !after.serverDeaf && await m.voice.setDeaf(true, 'Waiting room').then(() => true, () => false)) muted.add(m.id);
          if (calls.has(m.id)) return;
          const ping = cfg.ping ? cfg.staffRoles : [];
          const body = card(m, `${ping.map((r) => `<@&${r}>`).join(' ')}\n<t:${Math.floor(Date.now() / 1000)}:R>`, v2.button(`voicesupport:take:${m.id}`, T('Take the call', "Prendre l'appel"), 'success', '🎧'));
          const msg = await send(guildId, cfg.staffChannel, { ...body, allowedMentions: { parse: [], roles: ping } });
          if (msg) calls.set(m.id, msg);
          return;
        }
        // A deafen can only be lifted while the person is in a voice channel, so it is done as soon as they land in one.
        if (after.channelId && muted.has(m.id)) { muted.delete(m.id); await m.voice.setDeaf(false, 'Left the waiting room').catch(() => {}); }
        if (before.channelId === cfg.waiting && calls.has(m.id)) await close(m, cfg.rooms.includes(after.channelId) ? T('Taken care of.', 'Pris en charge.') : T('Left the waiting room.', "A quitté la salle d'attente."));
      },
    },
    async interactions(i, { cfg, args: [what, id] }) {
      const no = (text) => i.reply({ content: text, flags: 64 });
      if (what !== 'take') return;
      if (!cfg.staffRoles.some((r) => i.member.roles.cache.has(r))) return no(T('Only the support staff can take a call.', "Seule l'équipe de soutien peut prendre un appel."));
      const m = i.guild.members.cache.get(id);
      if (!m || m.voice.channelId !== cfg.waiting) return i.update(m ? card(m, T('No longer waiting.', "N'attend plus.")) : v2.msg(v2.text('—')));
      const rooms = cfg.rooms.map((r) => i.guild.channels.cache.get(r)).filter(Boolean);
      const room = rooms.find((r) => r.members.has(i.user.id)) ?? rooms.find((r) => !r.members.size);
      if (!room) return no(T('Every support room is busy.', 'Toutes les salles de soutien sont occupées.'));
      calls.delete(m.id);
      await i.update(card(m, `${T('Taken by', 'Pris par')} ${i.user} · ${room}`));
      await m.voice.setChannel(room, `Support: ${i.user.username}`);
      if (i.member.voice.channelId && i.member.voice.channelId !== room.id) await i.member.voice.setChannel(room).catch(() => {});
    },
  };
};
