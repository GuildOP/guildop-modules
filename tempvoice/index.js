export default ({ z, discord, client, db, tr, fill, v2, send, shared = (f) => f }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { ChannelType, PermissionFlagsBits: P, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const making = new Set();
  const row = (id) => db.get('SELECT * FROM tempvoice WHERE channel_id = ?', id);
  const forget = (id) => db.run('DELETE FROM tempvoice WHERE channel_id = ?', id);

  const panel = shared((owner) => v2.msg(v2.card({ color: 0x23a559, parts: [
    v2.text(`### 🎛️ ${T('Your voice channel', 'Ton salon vocal')}\n<@${owner}> ${T('can change it with these buttons. It disappears when everyone leaves.', 'peut le modifier avec ces boutons. Il disparaît quand tout le monde part.')}`),
    v2.row(v2.button('tempvoice:name', T('Rename', 'Renommer'), 'secondary', '✏️'), v2.button('tempvoice:limit', T('Limit', 'Limite'), 'secondary', '👥'), v2.button('tempvoice:lock', T('Lock', 'Verrouiller'), 'secondary', '🔒'), v2.button('tempvoice:open', T('Open', 'Ouvrir'), 'secondary', '🔓'), v2.button('tempvoice:claim', T('Claim', 'Reprendre'), 'secondary', '👑')),
  ] }), { users: [owner] }));

  async function leave(ch) {
    if (!ch || !row(ch.id) || ch.members.size) return;
    forget(ch.id);
    await ch.delete().catch((e) => { if (e.code !== 10003) console.warn(`[tempvoice] ${e.message}`); });
  }

  return {
    memberLanguage: true,
    schema: z.object({
      hubs: z.array(snowflake).max(10).default([]),
      name: z.string().trim().min(1).max(80).default('🔊 {user}'),
      limit: z.number().int().min(0).max(99).default(0),
      category: snowflake.nullable().default(null),
      max: z.number().int().min(1).max(100).default(30),
    }),
    fields: [
      { key: 'hubs', type: 'voices', label: { en: 'Channels to join to get your own', fr: 'Salons à rejoindre pour obtenir le sien' }, help: { en: 'The button above creates one.', fr: 'Le bouton ci-dessus en crée un.' } },
      { key: 'name', type: 'text', label: { en: 'Name of the new channel ({user})', fr: 'Nom du nouveau salon ({user})' } },
      { key: 'limit', type: 'number', label: { en: 'People at most (0 = no limit)', fr: 'Personnes au maximum (0 = aucune limite)' } },
      { key: 'category', type: 'category', label: { en: 'Category (empty = same as the hub)', fr: 'Catégorie (vide = la même que le salon de départ)' } },
      { key: 'max', type: 'number', label: { en: 'Temporary channels at the same time', fr: 'Salons temporaires en même temps' } },
    ],
    actions: [{
      key: 'hub', label: { en: 'Create the hub channel', fr: 'Créer le salon de départ' }, help: { en: 'Then pick it in the settings below and save.', fr: 'Choisis-le ensuite dans les réglages plus bas et enregistre.' },
      async run({ cfg, guild }) { const ch = await guild.channels.create({ name: T('➕ Create a channel', '➕ Créer un salon'), type: ChannelType.GuildVoice, parent: cfg.category }); return { message: ch.name }; },
    }],
    userData: [{ table: 'tempvoice', column: 'owner_id', onDelete: 'anonymize', label: { en: 'The temporary voice channel you have open', fr: 'Le salon vocal temporaire que tu as ouvert' } }],
    tables: ['tempvoice'],
    migrations: ['CREATE TABLE tempvoice (channel_id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, owner_id TEXT NOT NULL);'],
    events: {
      async voiceStateUpdate({ cfg, guildId }, before, after) {
        if (before.channelId && before.channelId !== after.channelId) await leave(before.channel);
        const m = after.member;
        if (!after.channelId || before.channelId === after.channelId || !cfg.hubs.includes(after.channelId) || !m || making.has(m.id)) return;
        if (db.get('SELECT COUNT(*) AS n FROM tempvoice WHERE guild_id = ?', guildId).n >= cfg.max) return;
        making.add(m.id);
        try {
          const ch = await after.guild.channels.create({
            name: fill(cfg.name, { user: m.displayName }).slice(0, 100), type: ChannelType.GuildVoice, parent: cfg.category ?? after.channel.parentId, userLimit: cfg.limit,
            permissionOverwrites: [...(after.channel.parent?.permissionOverwrites.cache.values() ?? []), { id: after.guild.members.me.id, allow: [P.ViewChannel, P.Connect, P.ManageChannels, P.MoveMembers] }],
          });
          db.run('INSERT INTO tempvoice (channel_id, guild_id, owner_id) VALUES (?, ?, ?)', ch.id, guildId, m.id);
          // They may have left while the channel was being made.
          await m.voice.setChannel(ch).catch(() => leave(ch));
          if (ch.members.size || m.voice.channelId === ch.id) await ch.send(panel(m.id)).catch(() => {});
        } finally { making.delete(m.id); }
      },
      channelDelete(_, ch) { forget(ch.id); },
    },
    jobs: [{
      every: 60_000,
      // Channels emptied while the bot was offline.
      async run({ guildId }) {
        const g = client.guilds.cache.get(guildId);
        if (g) for (const r of db.all('SELECT channel_id FROM tempvoice WHERE guild_id = ?', guildId)) { const ch = g.channels.cache.get(r.channel_id); if (ch) await leave(ch); else forget(r.channel_id); }
      },
    }],
    async interactions(i, { args: [what] }) {
      const no = (text) => i.reply({ content: text, flags: 64 });
      const r = row(i.channelId);
      if (!r) return no(T('This channel is not temporary.', "Ce salon n'est pas temporaire."));
      const ch = i.channel;
      if (what === 'claim') {
        if (r.owner_id === i.user.id || ch.members.has(r.owner_id)) return no(T('The owner is still here.', 'Le propriétaire est encore là.'));
        if (!ch.members.has(i.user.id)) return no(T('Join the channel first.', "Rejoins d'abord le salon."));
        db.run('UPDATE tempvoice SET owner_id = ? WHERE channel_id = ?', i.user.id, ch.id);
        return i.update(panel(i.user.id));
      }
      if (r.owner_id !== i.user.id) return no(T('Only the owner of the channel can do that.', 'Seul le propriétaire du salon peut faire cela.'));
      if (what === 'lock' || what === 'open') {
        const everyone = i.guild.roles.everyone;
        if (what === 'lock') for (const m of ch.members.values()) await ch.permissionOverwrites.edit(m, { Connect: true });
        await ch.permissionOverwrites.edit(everyone, { Connect: what === 'lock' ? false : null });
        return no(what === 'lock' ? `🔒 ${T('Only the people already here can come back.', 'Seules les personnes déjà ici peuvent revenir.')}` : `🔓 ${T('Open to everyone.', 'Ouvert à tous.')}`);
      }
      if ((what === 'name' || what === 'limit') && !i.isModalSubmit()) {
        const input = new TextInputBuilder().setCustomId('v').setStyle(TextInputStyle.Short).setRequired(true).setLabel(what === 'name' ? T('New name', 'Nouveau nom') : T('People at most (0 = no limit)', 'Personnes au maximum (0 = aucune)')).setMaxLength(what === 'name' ? 80 : 2);
        return i.showModal(new ModalBuilder().setCustomId(`tempvoice:${what}`).setTitle(T('Your voice channel', 'Ton salon vocal')).addComponents(new ActionRowBuilder().addComponents(input)));
      }
      const v = i.isModalSubmit() ? i.fields.getTextInputValue('v').trim() : '';
      await i.deferReply({ flags: 64 });
      // Discord allows two renames every ten minutes: the answer must not hang on the third.
      const slow = new Promise((_, no2) => setTimeout(() => no2(new Error('slow')), 5000).unref());
      const change = what === 'name' ? ch.setName(v || i.member.displayName) : ch.setUserLimit(Math.min(99, Math.max(0, Number.parseInt(v, 10) || 0)));
      await Promise.race([change, slow]).then(() => i.editReply('✅'), (e) => { change.catch(() => {}); return i.editReply(e.message === 'slow' ? T('Discord limits renames: this one will apply in a few minutes.', 'Discord limite les changements de nom : celui-ci sera appliqué dans quelques minutes.') : `❌ ${T('Discord refused this change.', 'Discord a refusé ce changement.')}`); });
    },
  };
};
