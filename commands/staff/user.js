const {
    SlashCommandBuilder,
    ChannelType,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const db = require('../../db');
const { hasStaffRole } = require('../../utils/staffCheck');

// Exact Discord text channel ID where seized private threads are created
const SEIZE_CHANNEL_ID = '1579399713801904198';

// Staff role IDs (deduplicated) and fallback role names to ping inside the seized thread
const STAFF_PING_ROLE_IDS = ['1515707159579590826'];
const STAFF_PING_ROLE_NAMES = ['curator', 'mod', 'moderator', 'admin', 'staff'];

// Categories seized users should not see
const BLOCKED_CATEGORY_IDS = [
    '1515695147835199579',
    '1515695317117304873',
    '1515695085956632648',
];

// Category kept accessible during a Seized timeout
const PENDING_MODERATION_CATEGORY_NAMES = ['pending moderation', 'pending-moderation'];

function getStaffRoleMentions(guild) {
    const matchedIds = new Set();

    for (const id of STAFF_PING_ROLE_IDS) {
        if (guild.roles.cache.has(id)) {
            matchedIds.add(id);
        }
    }

    for (const [, role] of guild.roles.cache) {
        if (STAFF_PING_ROLE_NAMES.includes(role.name.trim().toLowerCase())) {
            matchedIds.add(role.id);
        }
    }

    return [...matchedIds].map((id) => `<@&${id}>`);
}

async function applySeizedCategoryAccess(guild, userId, hostCategoryId = null) {
    const categories = guild.channels.cache.filter(
        (ch) => ch.type === ChannelType.GuildCategory
    );

    for (const [, category] of categories) {
        const lowerName = category.name.trim().toLowerCase();
        const isPendingMod =
            PENDING_MODERATION_CATEGORY_NAMES.includes(lowerName) ||
            (hostCategoryId && category.id === hostCategoryId);

        if (isPendingMod) {
            await category.permissionOverwrites
                .edit(
                    userId,
                    {
                        ViewChannel: true,
                        ReadMessageHistory: true,
                    },
                    'Seized user: keep Pending Moderation category accessible'
                )
                .catch(() => {});
            continue;
        }

        if (BLOCKED_CATEGORY_IDS.includes(category.id)) {
            await category.permissionOverwrites
                .edit(
                    userId,
                    {
                        ViewChannel: false,
                        SendMessages: false,
                        Connect: false,
                    },
                    'Seized user: block restricted category'
                )
                .catch(() => {});
        }
    }
}

async function kickFromVoiceAndBlockChannel(member) {
    const voiceChannel = member.voice?.channel;
    if (!voiceChannel) return;

    await member.voice
        .disconnect('User placed under Seized timeout')
        .catch(() => {});

    await voiceChannel.permissionOverwrites
        .edit(
            member.id,
            {
                Connect: false,
                ViewChannel: false,
            },
            'Seized user: remove access to voice channel they were in'
        )
        .catch(() => {});
}

async function restoreUserServerAccess(guild, userId, threadId) {
    const categories = guild.channels.cache.filter(
        (ch) => ch.type === ChannelType.GuildCategory
    );

    for (const [, category] of categories) {
        await category.permissionOverwrites.delete(userId).catch(() => {});
    }

    const voiceChannels = guild.channels.cache.filter(
        (ch) =>
            ch.type === ChannelType.GuildVoice ||
            ch.type === ChannelType.GuildStageVoice
    );

    for (const [, vc] of voiceChannels) {
        if (vc.permissionOverwrites?.cache?.has(userId)) {
            await vc.permissionOverwrites.delete(userId).catch(() => {});
        }
    }

    const hostChannel =
        guild.channels.cache.get(SEIZE_CHANNEL_ID) ||
        (await guild.channels.fetch(SEIZE_CHANNEL_ID).catch(() => null));
    if (hostChannel?.permissionOverwrites) {
        await hostChannel.permissionOverwrites.delete(userId).catch(() => {});
    }

    if (threadId) {
        const thread =
            guild.channels.cache.get(threadId) ||
            (await guild.channels.fetch(threadId).catch(() => null));
        if (thread && thread.isThread()) {
            await thread.delete('Seized timeout ended or released').catch(() => {});
        }
    }

    await db.query(
        'DELETE FROM seized_timeouts WHERE guild_id = $1 AND user_id = $2;',
        [guild.id, userId]
    );
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('user')
        .setDescription('[MOD]: run moderation actions on a user.')
        .addUserOption((opt) =>
            opt
                .setName('user')
                .setDescription('Target member')
                .setRequired(true)
        )
        .addStringOption((opt) =>
            opt
                .setName('action')
                .setDescription('Moderation action to run')
                .setRequired(true)
                .addChoices(
                    { name: 'seize', value: 'seize' },
                    { name: 'release', value: 'release' },
                    { name: 'warn', value: 'warn' },
                    { name: 'kick', value: 'kick' },
                    { name: 'ban', value: 'ban' }
                )
        )
        .addIntegerOption((opt) =>
            opt
                .setName('duration')
                .setDescription('Optional duration in minutes (1 - 10080) for seize or warn timeout')
                .setMinValue(1)
                .setMaxValue(10080)
                .setRequired(false)
        )
        .addStringOption((opt) =>
            opt
                .setName('reason')
                .setDescription('Optional reason for the moderation action')
                .setRequired(false)
        ),

    async execute(interaction) {
        const isStaff = await hasStaffRole(interaction);
        if (!isStaff) {
            return interaction.reply({
                content: '⛔ Only staff members can use `/user`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const targetUser = interaction.options.getUser('user', true);
        const action = interaction.options.getString('action', true);
        const durationMinutes = interaction.options.getInteger('duration', false);
        const reason =
            interaction.options.getString('reason')?.trim() ||
            'No specific reason provided';

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        if (action === 'seize') {
            if (targetUser.bot) {
                return interaction.editReply('⚠️ Bots cannot be added to private moderation threads.');
            }

            const member = await interaction.guild.members
                .fetch(targetUser.id)
                .catch(() => null);
            if (!member) {
                return interaction.editReply('⚠️ Could not find that member in this server.');
            }

            if (!SEIZE_CHANNEL_ID || SEIZE_CHANNEL_ID === 'PASTE_TARGET_CHANNEL_ID_HERE') {
                return interaction.editReply(
                    '⚠️ Set `SEIZE_CHANNEL_ID` in `commands/staff/user.js` to your target text channel ID first.'
                );
            }

            const targetChannel =
                interaction.guild.channels.cache.get(SEIZE_CHANNEL_ID) ||
                (await interaction.guild.channels.fetch(SEIZE_CHANNEL_ID).catch(() => null));

            if (
                !targetChannel ||
                (targetChannel.type !== ChannelType.GuildText &&
                    targetChannel.type !== ChannelType.GuildAnnouncement)
            ) {
                return interaction.editReply(
                    `⚠️ Channel \`${SEIZE_CHANNEL_ID}\` was not found or is not a standard text channel.`
                );
            }

            // Clean up any previous active seized thread for this user
            const prev = await db.query(
                'SELECT thread_id FROM seized_timeouts WHERE guild_id = $1 AND user_id = $2;',
                [interaction.guildId, member.id]
            );
            if (prev.rows[0]?.thread_id) {
                await restoreUserServerAccess(interaction.guild, member.id, prev.rows[0].thread_id);
            }

            const cleanUsername =
                member.user.username
                    .toLowerCase()
                    .replace(/[^a-z0-9-_]/g, '-')
                    .replace(/-+/g, '-')
                    .replace(/^-|-$/g, '')
                    .slice(0, 40) || member.id;

            const thread = await targetChannel.threads.create({
                name: `seized-${cleanUsername}`,
                type: ChannelType.PrivateThread,
                invitable: false,
                reason: `Seized by ${interaction.user.tag}: ${reason}`,
            });

            // Allow host channel view first so Discord permits adding the member to its private thread
            await targetChannel.permissionOverwrites
                .edit(
                    member.id,
                    {
                        ViewChannel: true,
                        ReadMessageHistory: true,
                    },
                    'Seized user: allow host channel view for private thread'
                )
                .catch(() => {});

            await thread.members.add(member.id);
            await thread.members.add(interaction.user.id).catch(() => {});
            await applySeizedCategoryAccess(interaction.guild, member.id, targetChannel.parentId);
            await kickFromVoiceAndBlockChannel(member);

            const expiresAt =
                typeof durationMinutes === 'number'
                    ? new Date(Date.now() + durationMinutes * 60 * 1000)
                    : null;

            await db.query(
                `INSERT INTO seized_timeouts (
                    guild_id, user_id, thread_id, moderator_id, reason, expires_at
                 )
                 VALUES ($1, $2, $3, $4, $5, $6)
                 ON CONFLICT (guild_id, user_id)
                 DO UPDATE SET
                    thread_id = EXCLUDED.thread_id,
                    moderator_id = EXCLUDED.moderator_id,
                    reason = EXCLUDED.reason,
                    expires_at = EXCLUDED.expires_at;`,
                [
                    interaction.guildId,
                    member.id,
                    thread.id,
                    interaction.user.id,
                    reason,
                    expiresAt ? expiresAt.toISOString() : null,
                ]
            );

            const staffMentions = getStaffRoleMentions(interaction.guild);
            const pingLine = [member.toString(), ...staffMentions].join(' ');
            const durationText = expiresAt
                ? `<t:${Math.floor(expiresAt.getTime() / 1000)}:R> (${durationMinutes} min)`
                : 'Indefinite (until released)';

            const seizeEmbed = new EmbedBuilder()
                .setColor('#ef4444')
                .setTitle('🚨 User Seized')
                .setDescription(`**Reason:** ${reason}`)
                .addFields(
                    { name: 'User', value: `${member} (\`${member.id}\`)`, inline: true },
                    { name: 'Duration', value: durationText, inline: true }
                )
                .setTimestamp();

            await thread.send({
                content: pingLine,
                embeds: [seizeEmbed],
            });

            return interaction.editReply(
                `🚨 Created private thread ${thread} in ${targetChannel} and added ${member} (${expiresAt ? `**${durationMinutes} min**` : '**indefinite**'}).`
            );
        }

        if (action === 'release') {
            const res = await db.query(
                'SELECT thread_id FROM seized_timeouts WHERE guild_id = $1 AND user_id = $2;',
                [interaction.guildId, targetUser.id]
            );
            await restoreUserServerAccess(
                interaction.guild,
                targetUser.id,
                res.rows[0]?.thread_id || null
            );

            return interaction.editReply(
                `🔓 Released <@${targetUser.id}> and removed their Seized thread.`
            );
        }

        if (action === 'warn') {
            const member = await interaction.guild.members
                .fetch(targetUser.id)
                .catch(() => null);
            let timeoutNote = '';
            if (typeof durationMinutes === 'number') {
                if (!member || !member.moderatable) {
                    timeoutNote = ' (⚠️ Could not apply timeout — check role hierarchy)';
                } else {
                    await member.timeout(
                        durationMinutes * 60_000,
                        `Warned by ${interaction.user.tag}: ${reason}`
                    );
                    timeoutNote = ` + timed out for **${durationMinutes} min**`;
                }
            }

            await db.query(
                `INSERT INTO user_warnings (guild_id, user_id, moderator_id, reason)
                 VALUES ($1, $2, $3, $4);`,
                [interaction.guildId, targetUser.id, interaction.user.id, reason]
            );

            const countRes = await db.query(
                'SELECT COUNT(*)::int AS total FROM user_warnings WHERE guild_id = $1 AND user_id = $2;',
                [interaction.guildId, targetUser.id]
            );
            const total = countRes.rows[0]?.total ?? 1;

            return interaction.editReply(
                `⚠️ Warned <@${targetUser.id}>${timeoutNote} (Total warnings: **${total}**)\n• **Reason:** ${reason}`
            );
        }

        if (action === 'kick') {
            const member = await interaction.guild.members
                .fetch(targetUser.id)
                .catch(() => null);
            if (!member) {
                return interaction.editReply('⚠️ Could not find that member in this server.');
            }
            if (!member.kickable) {
                return interaction.editReply(
                    `⛔ Cannot kick ${member} — check that Kuroshio's role is above theirs and has **Kick Members**.`
                );
            }

            await member.kick(`Kicked by ${interaction.user.tag}: ${reason}`);
            return interaction.editReply(
                `👢 Kicked **${targetUser.tag}**.\n• **Reason:** ${reason}`
            );
        }

        if (action === 'ban') {
            const member = await interaction.guild.members
                .fetch(targetUser.id)
                .catch(() => null);
            if (member && !member.bannable) {
                return interaction.editReply(
                    `⛔ Cannot ban ${member} — check that Kuroshio's role is above theirs and has **Ban Members**.`
                );
            }

            await interaction.guild.members.ban(targetUser.id, {
                reason: `Banned by ${interaction.user.tag}: ${reason}`,
            });
            return interaction.editReply(
                `🔨 Banned **${targetUser.tag}**.\n• **Reason:** ${reason}`
            );
        }
    },

    restoreUserServerAccess,
};