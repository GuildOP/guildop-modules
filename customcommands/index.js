export default ({ z, discord, tr, fill, v2, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { SlashCommandBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  // The bot needs these. Any other name wins over the command of a module, and the panel says so.
  // Never add a name here: settings that already use it would stop loading.
  const RESERVED = ['privacy', 'rank', 'leaderboard', 'warn', 'warnings', 'timeout', 'kick', 'ban', 'embed'];

  const answer = (c, vars, userId) => {
    const text = fill(c.response, vars);
    return c.card
      ? v2.msg(v2.card({ color: v2.hex(c.color), parts: [v2.text(text), c.image ? v2.gallery(c.image) : null] }), { ephemeral: c.hidden, users: [userId] })
      : { content: text.slice(0, 2000), flags: c.hidden ? 64 : undefined, allowedMentions: { users: [userId] } };
  };
  const varsOf = (user, member, channel) => ({ user: `${user}`, username: member.displayName, server: member.guild.name, channel: `${channel ?? '#channel'}`, members: member.guild.memberCount });

  const run = async (i, c) => {
    if (c.roles.length && !c.roles.some((r) => i.member.roles.cache.has(r))) return i.reply({ content: T('You cannot use this command.', 'Tu ne peux pas utiliser cette commande.'), flags: 64 });
    await i.reply(answer(c, varsOf(i.user, i.member, i.channel), i.user.id));
    if (c.addRole) await i.member.roles.add(c.addRole, `/${c.name}`).catch(() => {});
    if (c.removeRole) await i.member.roles.remove(c.removeRole, `/${c.name}`).catch(() => {});
  };

  return {
    schema: z.object({
      commands: z.array(z.object({
        key: z.string().regex(/^[a-z0-9]{2,12}$/),
        name: z.string().trim().toLowerCase().regex(/^[\p{Ll}\p{N}_-]{1,32}$/u, 'lowercase letters, numbers, - and _').refine((n) => !RESERVED.includes(n), 'this name is already used by the bot'),
        description: z.string().trim().min(1).max(100),
        response: z.string().trim().min(1).max(3500),
        card: z.boolean().default(true),
        color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#5865f2'),
        image: z.string().max(400).regex(/^https:\/\/\S+$/).or(z.literal('')).default(''),
        hidden: z.boolean().default(false),
        roles: z.array(snowflake).max(10).default([]),
        addRole: snowflake.nullable().default(null),
        removeRole: snowflake.nullable().default(null),
      })).max(50).default([]).refine((l) => new Set(l.map((c) => c.name)).size === l.length, 'two commands have the same name'),
    }),
    fields: [{ key: 'commands', type: 'list', idKey: 'key', itemLabel: 'name', max: 50, label: { en: 'Commands', fr: 'Commandes' }, addLabel: { en: 'Add a command', fr: 'Ajouter une commande' },
      blank: { name: '', description: '', response: '', card: true, color: '#5865f2', image: '', hidden: false, roles: [], addRole: null, removeRole: null },
      fields: [
        { key: 'name', type: 'text', label: { en: 'Name, without the slash', fr: 'Nom, sans la barre oblique' } },
        { key: 'description', type: 'text', label: { en: 'Description shown by Discord', fr: 'Description affichée par Discord' } },
        { key: 'response', type: 'textarea', label: { en: 'Answer', fr: 'Réponse' }, help: { en: '{user} {username} {server} {channel} {members}', fr: '{user} {username} {server} {channel} {members}' } },
        { key: 'card', type: 'bool', label: { en: 'Show as a card', fr: 'Afficher en carte' } },
        { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
        { key: 'image', type: 'text', label: { en: 'Image in the card (https)', fr: 'Image dans la carte (https)' } },
        { key: 'hidden', type: 'bool', label: { en: 'Only the person who typed it sees the answer', fr: "Seule la personne qui l'écrit voit la réponse" } },
        { key: 'roles', type: 'roles', label: { en: 'Only for these roles (empty = everyone)', fr: 'Seulement pour ces rôles (vide = tous)' } },
        { key: 'addRole', type: 'role', label: { en: 'Role to give', fr: 'Rôle à donner' } },
        { key: 'removeRole', type: 'role', label: { en: 'Role to remove', fr: 'Rôle à retirer' } },
      ] }],
    previews: ({ cfg, member }) => cfg.commands.slice(0, 5).map((c) => ({ label: { en: `/${c.name}`, fr: `/${c.name}` }, payload: () => answer(c, varsOf(member.user, member), member.id) })),
    dynamicCommands: (cfg) => cfg.commands.map((c) => ({ data: new SlashCommandBuilder().setName(c.name).setDescription(c.description).setContexts(0), execute: (i) => run(i, c) })),
  };
};
