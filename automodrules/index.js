export default ({ z, discord, db, tr, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { AutoModerationActionType: Act, AutoModerationRuleEventType: On, AutoModerationRuleKeywordPresetType: Preset, AutoModerationRuleTriggerType: Trigger } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const lines = (s, max) => [...new Set(s.split('\n').map((w) => w.trim().slice(0, 60)).filter(Boolean))].slice(0, max);
  const NAME = { words: { en: 'GuildOP: words', fr: 'GuildOP : mots' }, presets: { en: 'GuildOP: insults and sexual content', fr: 'GuildOP : insultes et contenu sexuel' }, spam: { en: 'GuildOP: spam', fr: 'GuildOP : pourriel' }, mentions: { en: 'GuildOP: mentions', fr: 'GuildOP : mentions' } };

  // What each rule should be, or null when it is off. The bot only ever touches the rules it made.
  function wanted(cfg) {
    const block = (timeout) => [
      { type: Act.BlockMessage, metadata: cfg.message ? { customMessage: cfg.message } : {} },
      ...(cfg.alertChannel ? [{ type: Act.SendAlertMessage, metadata: { channel: cfg.alertChannel } }] : []),
      ...(timeout && cfg.timeoutMinutes ? [{ type: Act.Timeout, metadata: { durationSeconds: cfg.timeoutMinutes * 60 } }] : []),
    ];
    const words = lines(cfg.words, 1000);
    const patterns = cfg.blockInvites ? ['(?:discord(?:app)?\\.com/invite|discord\\.gg|dsc\\.gg)/[\\w-]+'] : [];
    const presets = [cfg.profanity && Preset.Profanity, cfg.sexual && Preset.SexualContent, cfg.slurs && Preset.Slurs].filter(Boolean);
    return {
      words: words.length || patterns.length ? { triggerType: Trigger.Keyword, triggerMetadata: { keywordFilter: words, regexPatterns: patterns, allowList: lines(cfg.allowed, 100) }, actions: block(true) } : null,
      presets: presets.length ? { triggerType: Trigger.KeywordPreset, triggerMetadata: { presets, allowList: lines(cfg.allowed, 1000) }, actions: block(false) } : null,
      spam: cfg.spam ? { triggerType: Trigger.Spam, actions: block(false) } : null,
      mentions: cfg.mentionLimit ? { triggerType: Trigger.MentionSpam, triggerMetadata: { mentionTotalLimit: cfg.mentionLimit, mentionRaidProtectionEnabled: cfg.raidProtection }, actions: block(true) } : null,
    };
  }

  return {
    schema: z.object({
      words: z.string().max(20000).default(''),
      allowed: z.string().max(4000).default(''),
      blockInvites: z.boolean().default(true),
      profanity: z.boolean().default(false),
      sexual: z.boolean().default(true),
      slurs: z.boolean().default(true),
      spam: z.boolean().default(true),
      mentionLimit: z.number().int().min(0).max(50).default(10),
      raidProtection: z.boolean().default(true),
      message: z.string().trim().max(150).default(''),
      alertChannel: snowflake.nullable().default(null),
      timeoutMinutes: z.number().int().min(0).max(40320).default(0),
      exemptRoles: z.array(snowflake).max(20).default([]),
      exemptChannels: z.array(snowflake).max(50).default([]),
    }),
    fields: [
      { type: 'group', label: { en: 'What is blocked', fr: 'Ce qui est bloqué' } },
      { key: 'slurs', type: 'bool', label: { en: 'Slurs and hate (list kept by Discord)', fr: 'Insultes haineuses (liste tenue par Discord)' } },
      { key: 'sexual', type: 'bool', label: { en: 'Sexual content (list kept by Discord)', fr: 'Contenu sexuel (liste tenue par Discord)' } },
      { key: 'profanity', type: 'bool', label: { en: 'Swear words (list kept by Discord)', fr: 'Gros mots (liste tenue par Discord)' }, help: { en: "Discord's lists are mostly in English. Add your French words below.", fr: 'Les listes de Discord sont surtout en anglais. Ajoute tes mots français plus bas.' } },
      { key: 'words', type: 'textarea', label: { en: 'Your words, one per line', fr: 'Tes mots, un par ligne' }, help: { en: 'Use * for the rest of a word: bad* also stops badly.', fr: 'Utilise * pour la suite du mot : mal* arrête aussi malade.' } },
      { key: 'allowed', type: 'textarea', label: { en: 'Words that are always fine, one per line', fr: 'Mots toujours permis, un par ligne' } },
      { key: 'blockInvites', type: 'bool', label: { en: 'Invites to other servers', fr: "Invitations vers d'autres serveurs" } },
      { key: 'spam', type: 'bool', label: { en: 'Messages that Discord sees as spam', fr: 'Messages que Discord reconnaît comme du pourriel' } },
      { key: 'mentionLimit', type: 'number', label: { en: 'Mentions allowed in a message (0 = no limit)', fr: 'Mentions permises dans un message (0 = aucune limite)' } },
      { key: 'raidProtection', type: 'bool', label: { en: 'Watch for waves of mentions', fr: 'Surveiller les vagues de mentions' } },
      { type: 'group', label: { en: 'What happens', fr: 'Ce qui se passe' } },
      { key: 'message', type: 'text', label: { en: 'Message shown to the author (optional)', fr: "Message montré à l'auteur (optionnel)" } },
      { key: 'alertChannel', type: 'channel', label: { en: 'Staff channel for alerts (optional)', fr: "Salon de l'équipe pour les alertes (optionnel)" } },
      { key: 'timeoutMinutes', type: 'number', label: { en: 'Timeout for your words and mentions (0 = none)', fr: 'Sourdine pour tes mots et les mentions (0 = aucune)' } },
      { key: 'exemptRoles', type: 'roles', label: { en: 'Roles that are not checked', fr: 'Rôles jamais vérifiés' } },
      { key: 'exemptChannels', type: 'channels', label: { en: 'Channels that are not checked', fr: 'Salons jamais vérifiés' } },
    ],
    presets: [
      { key: 'light', label: { en: 'Light', fr: 'Léger' }, config: { slurs: true, sexual: false, profanity: false, spam: true, blockInvites: false, mentionLimit: 20, timeoutMinutes: 0 } },
      { key: 'family', label: { en: 'Family friendly', fr: 'Tout public' }, config: { slurs: true, sexual: true, profanity: true, spam: true, blockInvites: true, mentionLimit: 8, timeoutMinutes: 10 } },
    ],
    actions: [{
      key: 'apply', label: { en: 'Send the rules to Discord', fr: 'Envoyer les règles à Discord' }, help: { en: 'Creates or updates the rules named "GuildOP". Your other AutoMod rules are not touched. A rule you turned off here is removed.', fr: 'Crée ou met à jour les règles nommées « GuildOP ». Tes autres règles AutoMod ne changent pas. Une règle désactivée ici est retirée.' },
      async run({ cfg, guild, guildId }) {
        if (!guild.members.me.permissions.has('ManageGuild')) throw new Error(T('Give me the Manage Server permission first.', "Donne-moi d'abord la permission Gérer le serveur."));
        const live = await guild.autoModerationRules.fetch();
        const done = [], failed = [];
        for (const [kind, rule] of Object.entries(wanted(cfg))) {
          const old = live.get(db.get('SELECT rule_id FROM automodrules WHERE guild_id = ? AND kind = ?', guildId, kind)?.rule_id);
          try {
            if (!rule) {
              if (old) { await old.delete('GuildOP'); done.push(`➖ ${tr(NAME[kind])}`); }
              db.run('DELETE FROM automodrules WHERE guild_id = ? AND kind = ?', guildId, kind);
              continue;
            }
            const roles = cfg.exemptRoles.filter((r) => guild.roles.cache.has(r)), channels = cfg.exemptChannels.filter((c) => guild.channels.cache.has(c));
            const body = { name: tr(NAME[kind]), enabled: true, actions: rule.actions, ...(rule.triggerMetadata ? { triggerMetadata: rule.triggerMetadata } : {}), exemptRoles: roles, exemptChannels: channels, reason: 'GuildOP' };
            const now = old ? await old.edit(body) : await guild.autoModerationRules.create({ ...body, eventType: On.MessageSend, triggerType: rule.triggerType });
            db.run('INSERT INTO automodrules (guild_id, kind, rule_id) VALUES (?, ?, ?) ON CONFLICT(guild_id, kind) DO UPDATE SET rule_id = excluded.rule_id', guildId, kind, now.id);
            done.push(`✅ ${tr(NAME[kind])}`);
          } catch (e) {
            // Discord allows one spam, one preset and one mention rule per server.
            failed.push(`❌ ${tr(NAME[kind])}: ${/max/i.test(e.message) ? T('the server already has a rule of this kind. Delete it in Server Settings, AutoMod.', 'le serveur a déjà une règle de ce genre. Supprime-la dans Paramètres du serveur, AutoMod.') : e.message}`);
          }
        }
        if (failed.length) throw new Error([...done, ...failed].join('\n'));
        return { message: done.join('\n') || T('Nothing to send.', 'Rien à envoyer.') };
      },
    }],
    tables: ['automodrules'],
    migrations: ['CREATE TABLE automodrules (guild_id TEXT NOT NULL, kind TEXT NOT NULL, rule_id TEXT NOT NULL, PRIMARY KEY (guild_id, kind));'],
  };
};
