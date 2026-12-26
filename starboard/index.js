export default ({ z, discord, db, tr }) => {
  const { EmbedBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);

  // A server emoji is written <:name:id>; an ordinary one is itself.
  const same = (setting, emoji) => { const id = /^<a?:\w+:(\d+)>$/.exec(setting)?.[1]; return id ? emoji.id === id : !emoji.id && emoji.name === setting; };

  async function check({ cfg }, reaction) {
    if (!cfg.channel || !same(cfg.emoji, reaction.emoji)) return;
    if (reaction.partial) reaction = await reaction.fetch().catch(() => null);
    const msg = reaction.message.partial ? await reaction.message.fetch().catch(() => null) : reaction.message;
    if (!reaction || !msg || msg.author?.bot || msg.channelId === cfg.channel || cfg.ignoredChannels.includes(msg.channelId) || (cfg.skipNsfw && msg.channel?.nsfw)) return;
    const board = msg.guild.channels.cache.get(cfg.channel);
    if (!board?.isTextBased()) return;
    const count = reaction.count;
    const row = db.get('SELECT star_message_id FROM starboard WHERE message_id = ?', msg.id);
    const header = `${cfg.emoji} **${count}** · <#${msg.channelId}>`;
    if (row) {
      const existing = await board.messages.fetch(row.star_message_id).catch(() => null);
      if (cfg.removeBelow && count < cfg.threshold) { await existing?.delete().catch(() => {}); db.run('DELETE FROM starboard WHERE message_id = ?', msg.id); return; }
      return void (await existing?.edit({ content: header }));
    }
    if (count < cfg.threshold) return;
    const embed = new EmbedBuilder().setColor(parseInt(cfg.color.slice(1), 16)).setAuthor({ name: msg.member?.displayName ?? msg.author.username, iconURL: msg.author.displayAvatarURL() })
      .setDescription(msg.content || null).addFields({ name: tr({ en: 'Original', fr: 'Original' }), value: `[${tr({ en: 'Jump to message', fr: 'Aller au message' })}](${msg.url})` }).setTimestamp(msg.createdAt);
    const image = msg.attachments.find((a) => a.contentType?.startsWith('image/'));
    if (image) embed.setImage(image.url);
    const sent = await board.send({ content: header, embeds: [embed] });
    db.run('INSERT OR REPLACE INTO starboard (message_id, star_message_id) VALUES (?, ?)', msg.id, sent.id);
  }

  return {
    schema: z.object({
      channel: snowflake.nullable().default(null), threshold: z.number().int().min(1).max(50).default(3), emoji: z.string().trim().min(1).max(60).default('⭐'),
      color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#f0b232'),
      ignoredChannels: z.array(snowflake).max(25).default([]),
      skipNsfw: z.boolean().default(true),
      removeBelow: z.boolean().default(false),
    }),
    fields: [
      { key: 'channel', type: 'channel', label: { en: 'Starboard channel', fr: 'Salon du starboard' } },
      { key: 'threshold', type: 'number', label: { en: 'Stars needed', fr: "Nombre d'étoiles requis" }, min: 1, max: 50 },
      { key: 'emoji', type: 'text', label: { en: 'Emoji', fr: 'Émoji' }, help: { en: 'An ordinary emoji, or one of your server written <:name:id>', fr: 'Un émoji ordinaire, ou un de ton serveur écrit <:nom:id>' } },
      { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
      { key: 'ignoredChannels', type: 'channels', label: { en: 'Channels that never reach the starboard', fr: 'Salons qui ne vont jamais au starboard' } },
      { key: 'skipNsfw', type: 'bool', label: { en: 'Ignore age-restricted channels', fr: 'Ignorer les salons réservés aux adultes' } },
      { key: 'removeBelow', type: 'bool', label: { en: 'Remove the post if it falls under the threshold', fr: 'Retirer le message s\'il repasse sous le seuil' } },
    ],
    tables: ['starboard'],
    migrations: ['CREATE TABLE starboard (message_id TEXT PRIMARY KEY, star_message_id TEXT NOT NULL);'],
    events: { messageReactionAdd: check, messageReactionRemove: check },
  };
};
