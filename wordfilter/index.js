export default ({ z, tr, v2, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  // "Ç@CÂ", "c4ca" and "ca\u200bca" all read as "caca": accents, look-alike characters and invisible ones are undone first.
  const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
  const plain = (s) => s.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').toLowerCase().replace(/[013457@$!]/g, (c) => LEET[c]);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // One expression per list, rebuilt only when the text of the list changes.
  const compiled = new Map();
  function matcher(l) {
    const key = `${l.mode} ${l.words}`;
    const hit = compiled.get(l.key);
    if (hit?.key === key) return hit.re;
    const words = [...new Set(l.words.split(/[\n,]/).map((w) => plain(w.trim())).filter((w) => w.length > 1))].sort((a, b) => b.length - a.length).map((w) => esc(w).replace(/\s+/g, '\\s+'));
    const re = words.length ? new RegExp(l.mode === 'word' ? `(?<![\\p{L}\\p{N}])(?:${words.join('|')})(?![\\p{L}\\p{N}])` : words.join('|'), 'u') : null;
    compiled.set(l.key, { key, re });
    return re;
  }
  // "s p a c e d" letters are joined back into a word.
  const joined = (s) => s.replace(/(?<![\p{L}\p{N}])(?:[\p{L}\p{N}][\s._*-]+){2,}[\p{L}\p{N}](?![\p{L}\p{N}])/gu, (m) => m.replace(/[\s._*-]+/g, ''));

  async function check({ cfg, guildId }, m) {
    if (!m.guild || !m.author || m.author.bot || !m.member || !m.content) return;
    if (cfg.ignoreStaff && m.member.permissions.has('ManageMessages')) return;
    const text = plain(m.content);
    const list = cfg.lists.find((l) => (!l.channels.length || l.channels.includes(m.channelId)) && !l.exemptChannels.includes(m.channelId) && !l.exemptRoles.some((r) => m.member.roles.cache.has(r))
      && (matcher(l)?.test(text) || (cfg.spaced && matcher(l)?.test(joined(text)))));
    if (!list) return;
    const deleted = await m.delete().then(() => true, () => false);
    const timed = cfg.timeoutMinutes ? await m.member.timeout(cfg.timeoutMinutes * 60_000, `${T('Word filter', 'Filtre de mots')}: ${list.name}`).then(() => true, () => false) : false;
    if (cfg.notify) await m.channel.send({ content: `${m.author} ${T('watch your language, your message was removed.', 'surveille ton langage, ton message a été retiré.')}`, allowedMentions: { users: [m.author.id] } }).then((x) => setTimeout(() => x.delete().catch(() => {}), 6000).unref()).catch(() => {});
    await send(guildId, cfg.logChannel, v2.msg(v2.card({ color: 0xf0b232, parts: [v2.text(`### 🤐 ${m.author} · ${m.channel}\n**${T('List', 'Liste')}:** ${list.name}${timed ? ` · ${T('timeout', 'sourdine')} ${cfg.timeoutMinutes} min` : ''}${deleted ? '' : ` · ⚠️ ${T('could not delete the message', "impossible de supprimer le message")}`}\n||${m.content.replaceAll('|', '\\|').slice(0, 800)}||`)] })));
  }

  return {
    schema: z.object({
      ignoreStaff: z.boolean().default(true), spaced: z.boolean().default(false), notify: z.boolean().default(true), timeoutMinutes: z.number().int().min(0).max(1440).default(0), logChannel: snowflake.nullable().default(null),
      lists: z.array(z.object({ key: z.string().regex(/^[a-z0-9]{2,12}$/), name: z.string().trim().min(1).max(60), mode: z.enum(['word', 'contains']).default('word'), words: z.string().max(20000).default(''), channels: z.array(snowflake).max(50).default([]), exemptChannels: z.array(snowflake).max(50).default([]), exemptRoles: z.array(snowflake).max(20).default([]) })).max(20).default([]),
    }),
    fields: [
      { key: 'ignoreStaff', type: 'bool', label: { en: 'Never filter people who can manage messages', fr: 'Ne jamais filtrer les personnes qui peuvent gérer les messages' } },
      { key: 'spaced', type: 'bool', label: { en: 'Also catch s p a c e d words', fr: 'Attraper aussi les mots e s p a c é s' } },
      { key: 'notify', type: 'bool', label: { en: 'Tell the member (message erased after 6 seconds)', fr: 'Avertir le membre (message effacé après 6 secondes)' } },
      { key: 'timeoutMinutes', type: 'number', label: { en: 'Timeout (minutes, 0 = none)', fr: 'Sourdine (minutes, 0 = aucune)' } },
      { key: 'logChannel', type: 'channel', label: { en: 'Log channel', fr: 'Salon des journaux' } },
      { key: 'lists', type: 'list', idKey: 'key', itemLabel: 'name', max: 20, label: { en: 'Word lists', fr: 'Listes de mots' }, addLabel: { en: 'Add a list', fr: 'Ajouter une liste' }, blank: { name: '', mode: 'word', words: '', channels: [], exemptChannels: [], exemptRoles: [] },
        fields: [
          { key: 'name', type: 'text', label: { en: 'Name of the list', fr: 'Nom de la liste' } },
          { key: 'mode', type: 'select', label: { en: 'Match', fr: 'Correspondance' }, options: [{ value: 'word', label: { en: 'Whole words', fr: 'Mots entiers' } }, { value: 'contains', label: { en: 'Anywhere, even inside a word', fr: "N'importe où, même dans un mot" } }] },
          { key: 'words', type: 'textarea', label: { en: 'Words, one per line', fr: 'Mots, un par ligne' }, help: { en: 'Accents, capitals and tricks like c4ts are handled for you.', fr: 'Les accents, les majuscules et les astuces comme ch4t sont gérés.' } },
          { key: 'channels', type: 'channels', label: { en: 'Only in these channels (empty = everywhere)', fr: 'Seulement dans ces salons (vide = partout)' } },
          { key: 'exemptChannels', type: 'channels', label: { en: 'Except in these channels', fr: 'Sauf dans ces salons' } },
          { key: 'exemptRoles', type: 'roles', label: { en: 'Except for these roles', fr: 'Sauf pour ces rôles' } },
        ] },
    ],
    events: { messageCreate: check, messageUpdate: (ctx, _old, m) => check(ctx, m) },
  };
};
