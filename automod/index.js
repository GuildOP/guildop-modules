export default ({ z, discord, tr }) => {
  const { EmbedBuilder, PermissionFlagsBits } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const recent = new Map(); // userId -> timestamps, for the spam check
  const INVITE = /(?:discord(?:app)?\.com\/invite|discord\.gg|dsc\.gg)\/[\w-]+/i;
  const LINK = /https?:\/\/([^\s/]+)/gi;
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function violation(cfg, m, edited) {
    const text = m.content;
    if (cfg.blockInvites && INVITE.test(text)) return tr({ en: 'Invite links are not allowed here.', fr: "Les liens d'invitation ne sont pas permis ici." });
    if (cfg.blockLinks) {
      const allowed = cfg.allowedDomains.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
      for (const [, host] of text.matchAll(LINK)) {
        const h = host.toLowerCase();
        if (!allowed.some((d) => h === d || h.endsWith(`.${d}`))) return tr({ en: 'Links are not allowed here.', fr: 'Les liens ne sont pas permis ici.' });
      }
    }
    const words = cfg.words.split('\n').map((w) => w.trim()).filter(Boolean);
    if (words.length && new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${words.map(escapeRe).join('|')})(?=$|[^\\p{L}\\p{N}])`, 'iu').test(text)) return tr({ en: 'That word is not allowed here.', fr: "Ce mot n'est pas permis ici." });
    if (cfg.maxCaps && text.length >= cfg.capsMinLength) {
      const letters = text.replace(/[^\p{L}]/gu, '');
      if (letters.length >= cfg.capsMinLength && (text.replace(/[^\p{Lu}]/gu, '').length / letters.length) * 100 >= cfg.maxCaps) return tr({ en: 'Too many capital letters.', fr: 'Trop de majuscules.' });
    }
    if (cfg.maxEmojis && (text.match(/\p{Extended_Pictographic}|<a?:\w+:\d+>/gu) ?? []).length > cfg.maxEmojis) return tr({ en: 'Too many emojis.', fr: "Trop d'émojis." });
    if (cfg.blockRepeats && /(.)\1{9,}|\b(\S+)(?:\s+\2\b){4,}/iu.test(text)) return tr({ en: 'Do not repeat the same thing.', fr: 'Ne répète pas la même chose.' });
    if (cfg.maxMentions && m.mentions.users.size + m.mentions.roles.size > cfg.maxMentions) return tr({ en: 'Too many mentions.', fr: 'Trop de mentions.' });
    if (cfg.spamLimit && !edited) {
      const t = Date.now();
      const list = (recent.get(m.author.id) ?? []).filter((x) => t - x < 8000);
      list.push(t);
      recent.set(m.author.id, list);
      if (list.length > cfg.spamLimit) return tr({ en: 'Slow down: too many messages.', fr: 'Ralentis : trop de messages.' });
    }
    return null;
  }

  return {
    schema: z.object({
      words: z.string().max(3000).default(''),
      blockInvites: z.boolean().default(true),
      blockLinks: z.boolean().default(false),
      allowedDomains: z.string().max(500).default(''),
      maxCaps: z.number().int().min(0).max(100).default(0),
      capsMinLength: z.number().int().min(5).max(200).default(15),
      maxEmojis: z.number().int().min(0).max(50).default(0),
      blockRepeats: z.boolean().default(false),
      ignoredChannels: z.array(snowflake).max(25).default([]),
      warnPublic: z.boolean().default(true),
      maxMentions: z.number().int().min(0).max(50).default(6),
      spamLimit: z.number().int().min(0).max(30).default(0),
      timeoutMinutes: z.number().int().min(0).max(1440).default(0),
      logChannel: snowflake.nullable().default(null),
      exemptRoles: z.array(snowflake).max(10).default([]),
    }),
    fields: [
      { key: 'words', type: 'textarea', label: { en: 'Blocked words (one per line)', fr: 'Mots bloqués (un par ligne)' } },
      { key: 'blockInvites', type: 'bool', label: { en: 'Block Discord invite links', fr: "Bloquer les liens d'invitation Discord" } },
      { key: 'blockLinks', type: 'bool', label: { en: 'Block all links except the allowed domains', fr: 'Bloquer tous les liens sauf les domaines permis' } },
      { key: 'allowedDomains', type: 'text', label: { en: 'Allowed domains (comma separated)', fr: 'Domaines permis (séparés par des virgules)' } },
      { key: 'maxCaps', type: 'number', label: { en: 'Max percentage of capital letters (0 = off)', fr: 'Pourcentage max de majuscules (0 = désactivé)' } },
      { key: 'capsMinLength', type: 'number', label: { en: 'Only check messages with at least this many letters', fr: 'Vérifier seulement les messages avec au moins ce nombre de lettres' } },
      { key: 'maxEmojis', type: 'number', label: { en: 'Max emojis per message (0 = off)', fr: "Émojis max par message (0 = désactivé)" } },
      { key: 'blockRepeats', type: 'bool', label: { en: 'Block repeated characters or words', fr: 'Bloquer les caractères ou mots répétés' } },
      { key: 'warnPublic', type: 'bool', label: { en: 'Tell the member in the channel (disappears after 6 s)', fr: 'Prévenir le membre dans le salon (disparaît après 6 s)' } },
      { key: 'ignoredChannels', type: 'channels', label: { en: 'Channels AutoMod ignores', fr: 'Salons ignorés par AutoMod' } },
      { key: 'maxMentions', type: 'number', label: { en: 'Max mentions per message (0 = off)', fr: 'Mentions max par message (0 = désactivé)' }, min: 0, max: 50 },
      { key: 'spamLimit', type: 'number', label: { en: 'Max messages in 8 seconds (0 = off)', fr: 'Messages max en 8 secondes (0 = désactivé)' }, min: 0, max: 30 },
      { key: 'timeoutMinutes', type: 'number', label: { en: 'Timeout for the member (0 = only delete)', fr: 'Mise en sourdine du membre (0 = seulement supprimer)' }, min: 0, max: 1440 },
      { key: 'logChannel', type: 'channel', label: { en: 'Log channel (optional)', fr: 'Salon de journal (optionnel)' } },
      { key: 'exemptRoles', type: 'roles', label: { en: 'Exempt roles', fr: 'Rôles exemptés' } },
    ],
    presets: [
      { key: 'relaxed', label: { en: 'Relaxed', fr: 'Souple' }, help: { en: 'Invites and mass mentions only', fr: 'Invitations et mentions de masse seulement' }, config: { blockInvites: true, blockLinks: false, maxCaps: 0, maxEmojis: 0, blockRepeats: false, maxMentions: 10, spamLimit: 0, timeoutMinutes: 0 } },
      { key: 'balanced', label: { en: 'Balanced', fr: 'Équilibré' }, config: { blockInvites: true, blockLinks: false, maxCaps: 85, capsMinLength: 20, maxEmojis: 15, blockRepeats: true, maxMentions: 6, spamLimit: 7, timeoutMinutes: 0 } },
      { key: 'strict', label: { en: 'Strict', fr: 'Sévère' }, help: { en: 'No links, and a short timeout', fr: 'Aucun lien, et une courte sourdine' }, config: { blockInvites: true, blockLinks: true, maxCaps: 70, capsMinLength: 12, maxEmojis: 8, blockRepeats: true, maxMentions: 4, spamLimit: 5, timeoutMinutes: 5 } },
    ],
    events: { messageCreate: check, messageUpdate: checkEdit },
  };

  // Discord also sends an "edit" when a link preview loads: only a new text is checked.
  function checkEdit(ctx, before, m) {
    return !before.partial && before.content === m.content ? undefined : check(ctx, m, true);
  }

  async function check({ cfg }, m, edited = false) {
    if (!m.guild || !m.author || m.author.bot || !m.content || !m.member || cfg.ignoredChannels.includes(m.channelId)) return;
    if (m.member.permissions.has(PermissionFlagsBits.ManageMessages) || cfg.exemptRoles.some((r) => m.member.roles.cache.has(r))) return;
    const reason = violation(cfg, m, edited);
    if (!reason) return;
    await m.delete().catch(() => {});
    const note = !cfg.warnPublic ? null : await m.channel.send({ content: `<@${m.author.id}> ${reason}`, allowedMentions: { users: [m.author.id] } }).catch(() => null);
    if (note) setTimeout(() => note.delete().catch(() => {}), 6000);
    if (cfg.timeoutMinutes && m.member.moderatable) await m.member.timeout(cfg.timeoutMinutes * 60_000, 'AutoMod').catch(() => {});
    const log = cfg.logChannel && m.guild.channels.cache.get(cfg.logChannel);
    if (log?.isTextBased()) await log.send({ embeds: [new EmbedBuilder().setColor(0xf0b232).setTitle('AutoMod').setDescription(`${m.author.username} (<@${m.author.id}>) in <#${m.channelId}>`).addFields({ name: tr({ en: 'Reason', fr: 'Raison' }), value: reason }, { name: tr({ en: 'Message', fr: 'Message' }), value: m.content.slice(0, 900) })], allowedMentions: { parse: [] } });
  }
};
