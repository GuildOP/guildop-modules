export default ({ z, discord, db, tr }) => {
  const { EmbedBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);

  async function check({ cfg }, reaction) {
    if (!cfg.channel || reaction.emoji.name !== cfg.emoji) return;
    if (reaction.partial) reaction = await reaction.fetch().catch(() => null);
    const msg = reaction.message.partial ? await reaction.message.fetch().catch(() => null) : reaction.message;
    if (!reaction || !msg || msg.author?.bot || msg.channelId === cfg.channel) return;
    const board = msg.guild.channels.cache.get(cfg.channel);
    if (!board?.isTextBased()) return;
    const count = reaction.count;
    const row = db.get('SELECT star_message_id FROM starboard WHERE message_id = ?', msg.id);
    const header = `${cfg.emoji} **${count}** · <#${msg.channelId}>`;
    if (row) {
      const existing = await board.messages.fetch(row.star_message_id).catch(() => null);
      return void (await existing?.edit({ content: header }));
    }
    if (count < cfg.threshold) return;
    const embed = new EmbedBuilder().setColor(0xf0b232).setAuthor({ name: msg.member?.displayName ?? msg.author.username, iconURL: msg.author.displayAvatarURL() })
      .setDescription(msg.content || null).addFields({ name: tr({ en: 'Original', fr: 'Original' }), value: `[${tr({ en: 'Jump to message', fr: 'Aller au message' })}](${msg.url})` }).setTimestamp(msg.createdAt);
    const image = msg.attachments.find((a) => a.contentType?.startsWith('image/'));
    if (image) embed.setImage(image.url);
    const sent = await board.send({ content: header, embeds: [embed] });
    db.run('INSERT OR REPLACE INTO starboard (message_id, star_message_id) VALUES (?, ?)', msg.id, sent.id);
  }

  return {
    schema: z.object({ channel: snowflake.nullable().default(null), threshold: z.number().int().min(1).max(50).default(3), emoji: z.string().min(1).max(8).default('⭐') }),
    fields: [
      { key: 'channel', type: 'channel', label: { en: 'Starboard channel', fr: 'Salon du starboard' } },
      { key: 'threshold', type: 'number', label: { en: 'Stars needed', fr: "Nombre d'étoiles requis" }, min: 1, max: 50 },
      { key: 'emoji', type: 'text', label: { en: 'Emoji', fr: 'Émoji' } },
    ],
    migrations: ['CREATE TABLE starboard (message_id TEXT PRIMARY KEY, star_message_id TEXT NOT NULL);'],
    events: { messageReactionAdd: check, messageReactionRemove: check },
  };
};
