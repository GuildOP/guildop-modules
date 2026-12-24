export default ({ z, tr, fill, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const last = new Map(); // channel:tag -> time, so nobody makes the bot flood a channel

  return {
    schema: z.object({
      cooldown: z.number().int().min(0).max(300).default(3),
      tags: z.array(z.object({
        key: z.string().regex(/^[a-z0-9]{2,12}$/),
        trigger: z.string().trim().toLowerCase().regex(/^\S{2,48}$/u, 'one word, like $rules'),
        response: z.string().trim().min(1).max(1900),
        action: z.enum(['reply', 'send', 'delete']).default('reply'),
        channels: z.array(snowflake).max(25).default([]),
        roles: z.array(snowflake).max(10).default([]),
        addRole: snowflake.nullable().default(null),
        removeRole: snowflake.nullable().default(null),
      })).max(50).default([]),
    }),
    fields: [
      { key: 'cooldown', type: 'number', label: { en: 'Seconds between two uses of a word in a channel', fr: "Secondes entre deux utilisations d'un mot dans un salon" } },
      { key: 'tags', type: 'list', idKey: 'key', itemLabel: 'trigger', max: 50, label: { en: 'Words', fr: 'Mots' }, addLabel: { en: 'Add a word', fr: 'Ajouter un mot' },
        blank: { trigger: '$', response: '', action: 'reply', channels: [], roles: [], addRole: null, removeRole: null },
        fields: [
          { key: 'trigger', type: 'text', label: { en: 'Word that starts the message, like $rules or !ip', fr: 'Mot qui commence le message, comme $regles ou !ip' } },
          { key: 'response', type: 'textarea', label: { en: 'Answer', fr: 'Réponse' }, help: { en: '{user} {username} {server} {channel} {members}', fr: '{user} {username} {server} {channel} {members}' } },
          { key: 'action', type: 'select', label: { en: 'How to answer', fr: 'Comment répondre' }, options: [{ value: 'reply', label: { en: 'Reply to the message', fr: 'Répondre au message' } }, { value: 'send', label: { en: 'Post in the channel', fr: 'Écrire dans le salon' } }, { value: 'delete', label: { en: 'Post, and delete the message', fr: 'Écrire, et supprimer le message' } }] },
          { key: 'channels', type: 'channels', label: { en: 'Only in these channels (empty = everywhere)', fr: 'Seulement dans ces salons (vide = partout)' } },
          { key: 'roles', type: 'roles', label: { en: 'Only for these roles (empty = everyone)', fr: 'Seulement pour ces rôles (vide = tous)' } },
          { key: 'addRole', type: 'role', label: { en: 'Role to give', fr: 'Rôle à donner' } },
          { key: 'removeRole', type: 'role', label: { en: 'Role to remove', fr: 'Rôle à retirer' } },
        ] },
    ],
    events: {
      async messageCreate({ cfg }, m) {
        if (m.author.bot || !m.member || !m.content) return;
        const word = m.content.split(/\s/, 1)[0].toLowerCase();
        const tag = cfg.tags.find((t) => t.trigger === word);
        if (!tag || (tag.channels.length && !tag.channels.includes(m.channelId)) || (tag.roles.length && !tag.roles.some((r) => m.member.roles.cache.has(r)))) return;
        const key = `${m.channelId}:${tag.key}`;
        if (Date.now() - (last.get(key) ?? 0) < cfg.cooldown * 1000) return;
        if (last.size > 1000) last.clear();
        last.set(key, Date.now());
        const content = fill(tag.response, { user: `${m.author}`, username: m.member.displayName, server: m.guild.name, channel: `${m.channel}`, members: m.guild.memberCount }).slice(0, 2000);
        const allowedMentions = { users: [m.author.id], repliedUser: false };
        if (tag.action === 'reply') await m.reply({ content, allowedMentions });
        else await m.channel.send({ content, allowedMentions });
        if (tag.action === 'delete') await m.delete().catch(() => {});
        if (tag.addRole) await m.member.roles.add(tag.addRole, 'Cashtag').catch(() => {});
        if (tag.removeRole) await m.member.roles.remove(tag.removeRole, 'Cashtag').catch(() => {});
      },
    },
  };
};
