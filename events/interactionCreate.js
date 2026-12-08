const {
    Events,
    ChannelType,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    UserSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
    AttachmentBuilder,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const db = require('../db');
const { hasStaffRole } = require('../utils/staffCheck');
const { buildVcControlPanel } = require('../utils/vcPanel');
const { FONT_MAP } = require('../utils/fonts');
const { getRequiredExpForLevel } = require('../utils/leveling');
const { renderProfileCard } = require('../utils/profileCard');

// Stores pending user-select actions keyed by `${userId}:${channelId}`
const pendingVcActions = new Map();

function isValidHex(value) {
    if (!value) return null;
    const trimmed = value.trim();
    const hex = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
    return /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toLowerCase() : null;
}

function isValidHttpUrl(value) {
    if (!value) return null;
    try {
        const parsed = new URL(value.trim());
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            return parsed.toString();
        }
        return null;
    } catch {
        return null;
    }
}

async function getTempVcRow(channelId) {
    const res = await db.query(
        'SELECT channel_id, guild_id, owner_id, is_locked FROM temp_voice_channels WHERE channel_id = $1;',
        [channelId]
    );
    return res.rows[0] || null;
}

async function canControlTempVc(guildId, channelId, userId) {
    const vc = await getTempVcRow(channelId);
    if (!vc || vc.guild_id !== guildId) {
        return { allowed: false, vc: null, isOwner: false };
    }
    if (vc.owner_id === userId) {
        return { allowed: true, vc, isOwner: true };
    }
    const mgr = await db.query(
        'SELECT 1 FROM vc_managers WHERE channel_id = $1 AND user_id = $2;',
        [channelId, userId]
    );
    return { allowed: mgr.rowCount > 0, vc, isOwner: false };
}

async function setVoiceStatus(guild, channelId, statusText) {
    await guild.client.rest.put(`/channels/${channelId}/voice-status`, {
        body: { status: statusText || '' },
    });
}

async function spawnJtcLobby(guild) {
    const category = await guild.channels.create({
        name: '🌊 Kuroshio Voice',
        type: ChannelType.GuildCategory,
        reason: 'Join To Create category spawned via /jtcpanel',
    });

    const lobby = await guild.channels.create({
        name: '➕ Join To Create',
        type: ChannelType.GuildVoice,
        parent: category.id,
        reason: 'Join To Create lobby spawned via /jtcpanel',
    });

    await db.query(
        `INSERT INTO jtc_settings (guild_id, lobby_channel_id, category_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (guild_id)
         DO UPDATE SET lobby_channel_id = EXCLUDED.lobby_channel_id, category_id = EXCLUDED.category_id;`,
        [guild.id, lobby.id, category.id]
    );

    return { category, lobby };
}

async function refreshJtcLobby(guild) {
    const res = await db.query(
        'SELECT lobby_channel_id, category_id FROM jtc_settings WHERE guild_id = $1;',
        [guild.id]
    );
    const settings = res.rows[0];
    if (!settings) {
        return null;
    }

    // 1. Clean up stale or empty temporary VCs tracked in Neon
    const tempRows = await db.query(
        'SELECT channel_id FROM temp_voice_channels WHERE guild_id = $1;',
        [guild.id]
    );
    let cleanedCount = 0;

    for (const row of tempRows.rows) {
        const ch = guild.channels.cache.get(row.channel_id)
            || await guild.channels.fetch(row.channel_id).catch(() => null);

        if (!ch) {
            await db.query('DELETE FROM vc_managers WHERE channel_id = $1;', [row.channel_id]);
            await db.query('DELETE FROM temp_voice_channels WHERE channel_id = $1;', [row.channel_id]);
            cleanedCount++;
        } else {
            const humans = ch.members.filter((m) => !m.user.bot).size;
            if (humans === 0) {
                await ch.delete('Cleaned empty temp VC during JTC refresh').catch(() => {});
                await db.query('DELETE FROM vc_managers WHERE channel_id = $1;', [row.channel_id]);
                await db.query('DELETE FROM temp_voice_channels WHERE channel_id = $1;', [row.channel_id]);
                cleanedCount++;
            }
        }
    }

    // 2. Restore category if missing or renamed
    let category = settings.category_id
        ? guild.channels.cache.get(settings.category_id)
            || await guild.channels.fetch(settings.category_id).catch(() => null)
        : null;

    if (!category) {
        category = await guild.channels.create({
            name: '🌊 Kuroshio Voice',
            type: ChannelType.GuildCategory,
            reason: 'Restored JTC category via Refresh JTC',
        });
    } else if (category.name !== '🌊 Kuroshio Voice') {
        await category.setName('🌊 Kuroshio Voice', 'Refreshed JTC category name').catch(() => {});
    }

    // 3. Restore lobby channel in-place (or recreate only if deleted)
    let lobby = settings.lobby_channel_id
        ? guild.channels.cache.get(settings.lobby_channel_id)
            || await guild.channels.fetch(settings.lobby_channel_id).catch(() => null)
        : null;

    if (!lobby) {
        lobby = await guild.channels.create({
            name: '➕ Join To Create',
            type: ChannelType.GuildVoice,
            parent: category.id,
            reason: 'Restored missing JTC lobby via Refresh JTC',
        });
    } else {
        if (lobby.parentId !== category.id) {
            await lobby.setParent(category.id).catch(() => {});
        }
        if (lobby.name !== '➕ Join To Create') {
            await lobby.setName('➕ Join To Create', 'Refreshed JTC lobby name').catch(() => {});
        }
        await lobby.permissionOverwrites.set([], 'Reset JTC lobby permissions').catch(() => {});
    }

    await db.query(
        `UPDATE jtc_settings
         SET lobby_channel_id = $1, category_id = $2
         WHERE guild_id = $3;`,
        [lobby.id, category.id, guild.id]
    );

    return { lobby, cleanedCount };
}

async function removeJtcLobby(guild) {
    const res = await db.query(
        'SELECT lobby_channel_id, category_id FROM jtc_settings WHERE guild_id = $1;',
        [guild.id]
    );
    const settings = res.rows[0];

    if (settings?.lobby_channel_id) {
        const lobbyCh = guild.channels.cache.get(settings.lobby_channel_id)
            || await guild.channels.fetch(settings.lobby_channel_id).catch(() => null);
        if (lobbyCh) await lobbyCh.delete('Removed JTC lobby').catch(() => {});
    }

    if (settings?.category_id) {
        const catCh = guild.channels.cache.get(settings.category_id)
            || await guild.channels.fetch(settings.category_id).catch(() => null);
        if (catCh && catCh.children.cache.size === 0) {
            await catCh.delete('Removed empty JTC category').catch(() => {});
        }
    }

    await db.query('DELETE FROM jtc_settings WHERE guild_id = $1;', [guild.id]);
}

async function refreshProfileEphemeral(interaction, targetUserId) {
    const member = await interaction.guild.members.fetch(targetUserId).catch(() => null);
    const userObj = member?.user || (targetUserId === interaction.user.id ? interaction.user : null);

    const res = await db.query(
        `SELECT exp, level, message_count, bg_url, bg_blur, font_choice, bio,
                exp_bar_color, outline_color, text_color, username_color
         FROM users WHERE user_id = $1;`,
        [targetUserId]
    );
    const row = res.rows[0] || {};
    const level = row.level ?? 1;
    const exp = row.exp ?? 0;
    const messageCount = row.message_count ?? 0;
    const requiredExp = getRequiredExpForLevel(level);

    const buffer = await renderProfileCard({
        username: member?.displayName || userObj?.username || interaction.user.username,
        avatarUrl: (userObj || interaction.user).displayAvatarURL({ extension: 'png', size: 256 }),
        level,
        exp,
        requiredExp,
        messageCount,
        bgUrl: row.bg_url,
        bgBlur: row.bg_blur ?? true,
        fontChoice: row.font_choice || 'modern',
        bio: row.bio || 'Riding the Kuroshio current.',
        expBarColor: row.exp_bar_color || '#38bdf8',
        outlineColor: row.outline_color || '#7dd3fc',
        textColor: row.text_color || '#f8fafc',
        usernameColor: row.username_color || '#ffffff',
    });

    const attachment = new AttachmentBuilder(buffer, { name: 'kuroshio-profile.png' });
    const customizeRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`profile_customize_${targetUserId}`)
            .setLabel('Customize')
            .setStyle(ButtonStyle.Secondary)
    );

    await interaction.editReply({
        files: [attachment],
        components: [customizeRow],
    });
}

module.exports = {
    name: Events.InteractionCreate,
    async execute(interaction) {
        console.log(
            'Interaction received:',
            interaction.type,
            interaction.commandName || interaction.customId || ''
        );

        try {
            // 1. Slash Commands
            if (interaction.isChatInputCommand()) {
                const command = interaction.client.commands.get(interaction.commandName);
                if (!command) {
                    return interaction.reply({
                        content: `⚠️ Unknown command: \`/${interaction.commandName}\`.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }
                await command.execute(interaction);
                return;
            }

            // 2. Staff JTC Buttons (/jtcpanel)
            if (
                interaction.isButton() &&
                ['staff_jtc_spawn', 'staff_jtc_refresh', 'staff_jtc_disable'].includes(interaction.customId)
            ) {
                const isStaff = await hasStaffRole(interaction);
                if (!isStaff) {
                    return interaction.reply({
                        content: '⛔ Only **@Admin** or **@Curator** can use these controls.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                await interaction.deferReply({ flags: MessageFlags.Ephemeral });

                if (interaction.customId === 'staff_jtc_spawn') {
                    const existing = await db.query(
                        'SELECT lobby_channel_id FROM jtc_settings WHERE guild_id = $1;',
                        [interaction.guildId]
                    );
                    const currentLobbyId = existing.rows[0]?.lobby_channel_id;
                    if (currentLobbyId) {
                        const existingChannel = interaction.guild.channels.cache.get(currentLobbyId)
                            || await interaction.guild.channels.fetch(currentLobbyId).catch(() => null);
                        if (existingChannel) {
                            return interaction.editReply(
                                `⚠️ Only **1** Join To Create lobby is allowed. Active lobby: ${existingChannel}. Use **Refresh JTC** instead.`
                            );
                        }
                    }

                    const { lobby } = await spawnJtcLobby(interaction.guild);
                    return interaction.editReply(`✅ Created Join To Create lobby: ${lobby}`);
                }

                if (interaction.customId === 'staff_jtc_refresh') {
                    const refreshed = await refreshJtcLobby(interaction.guild);
                    if (!refreshed) {
                        return interaction.editReply(
                            '⚠️ No active Join To Create lobby found to refresh. Click **Spawn JTC** first.'
                        );
                    }
                    return interaction.editReply(
                        `🔄 Refreshed Join To Create lobby: ${refreshed.lobby} (cleaned **${refreshed.cleanedCount}** stale/empty room${refreshed.cleanedCount === 1 ? '' : 's'}).`
                    );
                }

                if (interaction.customId === 'staff_jtc_disable') {
                    await removeJtcLobby(interaction.guild);
                    return interaction.editReply('🗑️ Removed Join To Create settings and lobby channel.');
                }
            }

            // 3. VC Control Panel Buttons
            if (interaction.isButton() && interaction.customId.startsWith('vc_btn_')) {
                const vc = await getTempVcRow(interaction.channelId);
                if (!vc || vc.guild_id !== interaction.guildId) {
                    return interaction.reply({
                        content: '⚠️ This channel is not an active temporary VC.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (interaction.customId === 'vc_btn_claim') {
                    const ownerStillInVc = interaction.channel?.members?.has(vc.owner_id);
                    if (ownerStillInVc) {
                        return interaction.reply({
                            content: `⚠️ <@${vc.owner_id}> is still inside this VC.`,
                            flags: MessageFlags.Ephemeral,
                        });
                    }
                    if (!interaction.channel?.members?.has(interaction.user.id)) {
                        return interaction.reply({
                            content: '⚠️ You must be inside this VC to claim ownership.',
                            flags: MessageFlags.Ephemeral,
                        });
                    }
                    await db.query(
                        'UPDATE temp_voice_channels SET owner_id = $1 WHERE channel_id = $2;',
                        [interaction.user.id, vc.channel_id]
                    );
                    await db.query(
                        `INSERT INTO vc_managers (channel_id, user_id, granted_by)
                         VALUES ($1, $2, $3)
                         ON CONFLICT (channel_id, user_id) DO NOTHING;`,
                        [vc.channel_id, interaction.user.id, interaction.user.id]
                    );
                    if (interaction.message?.author?.id === interaction.client.user.id) {
                        await interaction.message.edit(buildVcControlPanel(interaction.user.id)).catch(() => {});
                    }
                    return interaction.reply({
                        content: `👑 You are now the owner of ${interaction.channel}.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const { allowed } = await canControlTempVc(
                    interaction.guildId,
                    interaction.channelId,
                    interaction.user.id
                );
                if (!allowed) {
                    return interaction.reply({
                        content: '⛔ Only this temporary VC owner or an authorized panel manager can use these controls.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (interaction.customId === 'vc_btn_clear_status') {
                    await setVoiceStatus(interaction.guild, vc.channel_id, '');
                    return interaction.reply({
                        content: '🧹 Cleared the voice channel status.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (interaction.customId === 'vc_btn_info') {
                    const channel = interaction.channel;
                    const mgrs = await db.query(
                        'SELECT user_id FROM vc_managers WHERE channel_id = $1;',
                        [vc.channel_id]
                    );
                    const mgrList = mgrs.rows.length
                        ? mgrs.rows.map((r) => `<@${r.user_id}>`).join(', ')
                        : 'None';

                    return interaction.reply({
                        content: [
                            `🌊 **Room Info — ${channel}**`,
                            `• **Owner:** <@${vc.owner_id}>`,
                            `• **Locked:** ${vc.is_locked ? 'Yes 🔒' : 'No 🔓'}`,
                            `• **User Limit:** ${channel.userLimit || 'Unlimited'}`,
                            `• **Panel Managers:** ${mgrList}`,
                        ].join('\n'),
                        flags: MessageFlags.Ephemeral,
                    });
                }
            }

            // 4. VC Control Panel Dropdowns
            if (
                interaction.isStringSelectMenu() &&
                ['vc_menu_settings', 'vc_menu_permissions'].includes(interaction.customId)
            ) {
                const { allowed, vc, isOwner } = await canControlTempVc(
                    interaction.guildId,
                    interaction.channelId,
                    interaction.user.id
                );
                if (!allowed || !vc) {
                    return interaction.reply({
                        content: '⛔ Only this temporary VC owner or an authorized panel manager can use this menu.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const choice = interaction.values[0];

                if (interaction.customId === 'vc_menu_settings') {
                    if (choice === 'rename') {
                        const modal = new ModalBuilder()
                            .setCustomId(`vc_modal_rename_${vc.channel_id}`)
                            .setTitle('Rename Temporary VC');
                        const input = new TextInputBuilder()
                            .setCustomId('vc_name_input')
                            .setLabel('New channel name (1–100 chars)')
                            .setStyle(TextInputStyle.Short)
                            .setMinLength(1)
                            .setMaxLength(100)
                            .setRequired(true);
                        modal.addComponents(new ActionRowBuilder().addComponents(input));
                        return interaction.showModal(modal);
                    }

                    if (choice === 'limit') {
                        const modal = new ModalBuilder()
                            .setCustomId(`vc_modal_limit_${vc.channel_id}`)
                            .setTitle('Set VC User Limit');
                        const input = new TextInputBuilder()
                            .setCustomId('vc_limit_input')
                            .setLabel('User limit (0 = unlimited, 1–99)')
                            .setStyle(TextInputStyle.Short)
                            .setMinLength(1)
                            .setMaxLength(2)
                            .setRequired(true);
                        modal.addComponents(new ActionRowBuilder().addComponents(input));
                        return interaction.showModal(modal);
                    }

                    if (choice === 'status') {
                        const modal = new ModalBuilder()
                            .setCustomId(`vc_modal_status_${vc.channel_id}`)
                            .setTitle('Set VC Status');
                        const input = new TextInputBuilder()
                            .setCustomId('vc_status_input')
                            .setLabel('Status text (leave blank to clear)')
                            .setStyle(TextInputStyle.Short)
                            .setMaxLength(120)
                            .setRequired(false);
                        modal.addComponents(new ActionRowBuilder().addComponents(input));
                        return interaction.showModal(modal);
                    }

                    if (choice === 'lock' || choice === 'unlock') {
                        const lockState = choice === 'lock';
                        await interaction.channel.permissionOverwrites.edit(
                            interaction.guild.roles.everyone,
                            { Connect: !lockState }
                        );
                        await db.query(
                            'UPDATE temp_voice_channels SET is_locked = $1 WHERE channel_id = $2;',
                            [lockState, vc.channel_id]
                        );
                        return interaction.reply({
                            content: lockState
                                ? '🔒 Locked this VC for `@everyone`.'
                                : '🔓 Unlocked this VC for `@everyone`.',
                            flags: MessageFlags.Ephemeral,
                        });
                    }

                    if (choice === 'ghost' || choice === 'unghost') {
                        const hideState = choice === 'ghost';
                        await interaction.channel.permissionOverwrites.edit(
                            interaction.guild.roles.everyone,
                            { ViewChannel: !hideState }
                        );
                        return interaction.reply({
                            content: hideState
                                ? '👻 Hid (ghosted) this VC from `@everyone`.'
                                : '👁️ Made this VC visible again to `@everyone`.',
                            flags: MessageFlags.Ephemeral,
                        });
                    }
                }

                if (interaction.customId === 'vc_menu_permissions') {
                    if (choice === 'transfer' && !isOwner) {
                        return interaction.reply({
                            content: '👑 Only the current VC owner can transfer room ownership.',
                            flags: MessageFlags.Ephemeral,
                        });
                    }

                    pendingVcActions.set(`${interaction.user.id}:${vc.channel_id}`, choice);
                    const userSelect = new UserSelectMenuBuilder()
                        .setCustomId(`vc_user_select_${vc.channel_id}`)
                        .setPlaceholder(`Select a member to ${choice}`);

                    return interaction.reply({
                        content: `Select a target member for **${choice}**:`,
                        components: [new ActionRowBuilder().addComponents(userSelect)],
                        flags: MessageFlags.Ephemeral,
                    });
                }
            }

            // 5. VC Target User Selection
            if (interaction.isUserSelectMenu() && interaction.customId.startsWith('vc_user_select_')) {
                const channelId = interaction.customId.replace('vc_user_select_', '');
                const key = `${interaction.user.id}:${channelId}`;
                const action = pendingVcActions.get(key);
                pendingVcActions.delete(key);

                const { allowed, vc, isOwner } = await canControlTempVc(
                    interaction.guildId,
                    channelId,
                    interaction.user.id
                );
                if (!allowed || !vc || !action) {
                    return interaction.update({
                        content: '⚠️ This VC action is no longer valid.',
                        components: [],
                    });
                }

                const targetId = interaction.values[0];
                const member = await interaction.guild.members.fetch(targetId).catch(() => null);
                if (!member) {
                    return interaction.update({
                        content: '⚠️ Could not find that member in this server.',
                        components: [],
                    });
                }

                if (action === 'kick') {
                    if (member.voice.channelId !== channelId) {
                        return interaction.update({
                            content: `⚠️ ${member} is not currently in this voice channel.`,
                            components: [],
                        });
                    }
                    await member.voice.disconnect('Disconnected via Kuroshio VC Control Panel');
                    return interaction.update({
                        content: `👢 Disconnected ${member} from the VC.`,
                        components: [],
                    });
                }

                if (action === 'mute') {
                    const nextMute = !member.voice.serverMute;
                    await member.voice.setMute(nextMute, 'Toggled via Kuroshio VC Control Panel');
                    return interaction.update({
                        content: `${nextMute ? '🔇 Server-muted' : '🔊 Unmuted'} ${member}.`,
                        components: [],
                    });
                }

                if (action === 'deafen') {
                    const nextDeaf = !member.voice.serverDeaf;
                    await member.voice.setDeaf(nextDeaf, 'Toggled via Kuroshio VC Control Panel');
                    return interaction.update({
                        content: `${nextDeaf ? '🎧 Server-deafened' : '🔉 Undeafened'} ${member}.`,
                        components: [],
                    });
                }

                if (action === 'transfer') {
                    if (!isOwner) {
                        return interaction.update({
                            content: '👑 Only the current VC owner can transfer ownership.',
                            components: [],
                        });
                    }
                    await db.query(
                        'UPDATE temp_voice_channels SET owner_id = $1 WHERE channel_id = $2;',
                        [member.id, channelId]
                    );
                    const panelMsg = interaction.message?.reference?.messageId
                        ? await interaction.channel.messages.fetch(interaction.message.reference.messageId).catch(() => null)
                        : null;
                    if (panelMsg && panelMsg.author.id === interaction.client.user.id) {
                        await panelMsg.edit(buildVcControlPanel(member.id)).catch(() => {});
                    }
                    return interaction.update({
                        content: `👑 Transferred VC ownership to ${member}.`,
                        components: [],
                    });
                }

                if (action === 'access') {
                    const existing = await db.query(
                        'SELECT 1 FROM vc_managers WHERE channel_id = $1 AND user_id = $2;',
                        [channelId, member.id]
                    );
                    if (existing.rowCount > 0) {
                        await db.query(
                            'DELETE FROM vc_managers WHERE channel_id = $1 AND user_id = $2;',
                            [channelId, member.id]
                        );
                        return interaction.update({
                            content: `🔑 Revoked VC panel access from ${member}.`,
                            components: [],
                        });
                    }
                    await db.query(
                        `INSERT INTO vc_managers (channel_id, user_id, granted_by)
                         VALUES ($1, $2, $3)
                         ON CONFLICT (channel_id, user_id) DO NOTHING;`,
                        [channelId, member.id, interaction.user.id]
                    );
                    return interaction.update({
                        content: `🔑 Granted VC panel access to ${member}.`,
                        components: [],
                    });
                }
            }

            // 5b. Profile Violation List Button
            if (interaction.isButton() && interaction.customId.startsWith('profile_violations_')) {
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                const targetUserId = interaction.customId.slice('profile_violations_'.length);

                const rowsRes = await db.query(
                    `SELECT id, moderator_id, reason, created_at
                     FROM user_warnings
                     WHERE guild_id = $1 AND user_id = $2
                     ORDER BY created_at DESC
                     LIMIT 15;`,
                    [interaction.guildId, targetUserId]
                );

                const rows = rowsRes.rows;
                if (rows.length === 0) {
                    const cleanEmbed = new EmbedBuilder()
                        .setColor('#22c55e')
                        .setTitle('✅ Clean Record')
                        .setDescription(`<@${targetUserId}> has **no warnings** on record. Status: **Clean**.`);

                    return interaction.editReply({ embeds: [cleanEmbed] });
                }

                const lines = rows.map((r) => {
                    const unix = Math.floor(new Date(r.created_at).getTime() / 1000);
                    return `**#${r.id}** • <t:${unix}:d> • By <@${r.moderator_id}>\n> ${r.reason}`;
                });

                const listEmbed = new EmbedBuilder()
                    .setColor('#f59e0b')
                    .setTitle('📋 Violation List')
                    .setDescription(
                        `User: <@${targetUserId}>\nStatus: **Not Clean (${rows.length} logged)**\n\n${lines.join('\n\n')}`.slice(0, 4096)
                    );

                return interaction.editReply({ embeds: [listEmbed] });
            }

            // 6. Profile Customize Button
            if (interaction.isButton() && interaction.customId.startsWith('profile_customize_')) {
                const targetUserId = interaction.customId.replace('profile_customize_', '');
                if (targetUserId !== interaction.user.id) {
                    return interaction.reply({
                        content: '⛔ You can only customize your own profile card.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const fontMenu = new StringSelectMenuBuilder()
                    .setCustomId(`profile_font_${targetUserId}`)
                    .setPlaceholder('Choose card font')
                    .addOptions(
                        Object.entries(FONT_MAP).map(([key, cfg]) => ({
                            label: cfg.label,
                            value: key,
                        }))
                    );

                const buttons = new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId(`profile_blur_${targetUserId}`)
                        .setLabel('Toggle Blur')
                        .setStyle(ButtonStyle.Secondary),
                    new ButtonBuilder()
                        .setCustomId(`profile_modal_bio_bg_${targetUserId}`)
                        .setLabel('Bio & Background')
                        .setStyle(ButtonStyle.Primary),
                    new ButtonBuilder()
                        .setCustomId(`profile_modal_colors_${targetUserId}`)
                        .setLabel('Hex Colors')
                        .setStyle(ButtonStyle.Primary)
                );

                return interaction.reply({
                    content: '🎨 Customize your Kuroshio profile card:',
                    components: [
                        new ActionRowBuilder().addComponents(fontMenu),
                        buttons,
                    ],
                    flags: MessageFlags.Ephemeral,
                });
            }

            // 7. Profile Font Select & Blur Toggle
            if (interaction.isStringSelectMenu() && interaction.customId.startsWith('profile_font_')) {
                const targetUserId = interaction.customId.replace('profile_font_', '');
                if (targetUserId !== interaction.user.id) {
                    return interaction.reply({
                        content: '⛔ You can only customize your own profile card.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const chosenFont = FONT_MAP[interaction.values[0]] ? interaction.values[0] : 'modern';
                await db.query(
                    'UPDATE users SET font_choice = $1 WHERE user_id = $2;',
                    [chosenFont, targetUserId]
                );
                await interaction.deferUpdate();
                await refreshProfileEphemeral(interaction, targetUserId);
                return;
            }

            if (interaction.isButton() && interaction.customId.startsWith('profile_blur_')) {
                const targetUserId = interaction.customId.replace('profile_blur_', '');
                if (targetUserId !== interaction.user.id) {
                    return interaction.reply({
                        content: '⛔ You can only customize your own profile card.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const currentRes = await db.query(
                    'SELECT bg_blur FROM users WHERE user_id = $1;',
                    [targetUserId]
                );
                const nextBlur = !(currentRes.rows[0]?.bg_blur ?? true);
                await db.query(
                    'UPDATE users SET bg_blur = $1 WHERE user_id = $2;',
                    [nextBlur, targetUserId]
                );
                await interaction.deferUpdate();
                await refreshProfileEphemeral(interaction, targetUserId);
                return;
            }

            // 8. Open Profile Modals (Bio & Background / Hex Colors)
            if (interaction.isButton() && interaction.customId.startsWith('profile_modal_bio_bg_')) {
                const targetUserId = interaction.customId.replace('profile_modal_bio_bg_', '');
                if (targetUserId !== interaction.user.id) {
                    return interaction.reply({
                        content: '⛔ You can only customize your own profile card.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const modal = new ModalBuilder()
                    .setCustomId(`profile_submit_bio_bg_${targetUserId}`)
                    .setTitle('Edit Bio & Background');

                const bioInput = new TextInputBuilder()
                    .setCustomId('bio_input')
                    .setLabel('Bio (up to 200 chars)')
                    .setStyle(TextInputStyle.Paragraph)
                    .setMaxLength(200)
                    .setRequired(false);

                const bgInput = new TextInputBuilder()
                    .setCustomId('bg_url_input')
                    .setLabel('Background Image URL (Level 5+ or "clear")')
                    .setStyle(TextInputStyle.Short)
                    .setMaxLength(500)
                    .setRequired(false);

                modal.addComponents(
                    new ActionRowBuilder().addComponents(bioInput),
                    new ActionRowBuilder().addComponents(bgInput)
                );
                return interaction.showModal(modal);
            }

            if (interaction.isButton() && interaction.customId.startsWith('profile_modal_colors_')) {
                const targetUserId = interaction.customId.replace('profile_modal_colors_', '');
                if (targetUserId !== interaction.user.id) {
                    return interaction.reply({
                        content: '⛔ You can only customize your own profile card.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const modal = new ModalBuilder()
                    .setCustomId(`profile_submit_colors_${targetUserId}`)
                    .setTitle('Edit Profile Hex Colors');

                const inputs = [
                    new TextInputBuilder()
                        .setCustomId('exp_bar_hex')
                        .setLabel('EXP Bar Hex (e.g. #38bdf8)')
                        .setStyle(TextInputStyle.Short)
                        .setMaxLength(10)
                        .setRequired(false),
                    new TextInputBuilder()
                        .setCustomId('outline_hex')
                        .setLabel('Outline Hex (e.g. #7dd3fc)')
                        .setStyle(TextInputStyle.Short)
                        .setMaxLength(10)
                        .setRequired(false),
                    new TextInputBuilder()
                        .setCustomId('text_hex')
                        .setLabel('Text Hex (e.g. #f8fafc)')
                        .setStyle(TextInputStyle.Short)
                        .setMaxLength(10)
                        .setRequired(false),
                    new TextInputBuilder()
                        .setCustomId('username_hex')
                        .setLabel('Username Hex (e.g. #ffffff)')
                        .setStyle(TextInputStyle.Short)
                        .setMaxLength(10)
                        .setRequired(false),
                ];

                modal.addComponents(...inputs.map((inp) => new ActionRowBuilder().addComponents(inp)));
                return interaction.showModal(modal);
            }

            // 9. Handle Modal Submissions (VC & Profile)
            if (interaction.isModalSubmit()) {
                if (interaction.customId.startsWith('vc_modal_rename_')) {
                    const channelId = interaction.customId.replace('vc_modal_rename_', '');
                    const { allowed } = await canControlTempVc(
                        interaction.guildId,
                        channelId,
                        interaction.user.id
                    );
                    if (!allowed) {
                        return interaction.reply({
                            content: '⛔ You do not have permission to rename this VC.',
                            flags: MessageFlags.Ephemeral,
                        });
                    }
                    const newName = interaction.fields.getTextInputValue('vc_name_input').trim();
                    await interaction.channel.setName(newName, 'Renamed via Kuroshio VC Control Panel');
                    return interaction.reply({
                        content: `✏️ Renamed VC to **${newName}**.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (interaction.customId.startsWith('vc_modal_limit_')) {
                    const channelId = interaction.customId.replace('vc_modal_limit_', '');
                    const { allowed } = await canControlTempVc(
                        interaction.guildId,
                        channelId,
                        interaction.user.id
                    );
                    if (!allowed) {
                        return interaction.reply({
                            content: '⛔ You do not have permission to change this VC user limit.',
                            flags: MessageFlags.Ephemeral,
                        });
                    }
                    const rawLimit = interaction.fields.getTextInputValue('vc_limit_input').trim();
                    const parsedLimit = Number.parseInt(rawLimit, 10);
                    if (Number.isNaN(parsedLimit) || parsedLimit < 0 || parsedLimit > 99) {
                        return interaction.reply({
                            content: '⚠️ Enter a valid number from `0` (unlimited) to `99`.',
                            flags: MessageFlags.Ephemeral,
                        });
                    }
                    await interaction.channel.setUserLimit(parsedLimit, 'Updated limit via Kuroshio VC Control Panel');
                    return interaction.reply({
                        content: `👥 Set VC user limit to **${parsedLimit === 0 ? 'Unlimited' : parsedLimit}**.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (interaction.customId.startsWith('vc_modal_status_')) {
                    const channelId = interaction.customId.replace('vc_modal_status_', '');
                    const { allowed } = await canControlTempVc(
                        interaction.guildId,
                        channelId,
                        interaction.user.id
                    );
                    if (!allowed) {
                        return interaction.reply({
                            content: '⛔ You do not have permission to change this VC status.',
                            flags: MessageFlags.Ephemeral,
                        });
                    }
                    const statusText = interaction.fields.getTextInputValue('vc_status_input').trim();
                    await setVoiceStatus(interaction.guild, channelId, statusText);
                    return interaction.reply({
                        content: statusText
                            ? `💬 Updated VC status to: **${statusText}**`
                            : '🧹 Cleared VC status.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (interaction.customId.startsWith('profile_submit_bio_bg_')) {
                    const targetUserId = interaction.customId.replace('profile_submit_bio_bg_', '');
                    if (targetUserId !== interaction.user.id) {
                        return interaction.reply({
                            content: '⛔ You can only edit your own profile.',
                            flags: MessageFlags.Ephemeral,
                        });
                    }

                    const bioVal = interaction.fields.getTextInputValue('bio_input').trim();
                    const bgRaw = interaction.fields.getTextInputValue('bg_url_input').trim();

                    const userRes = await db.query(
                        'SELECT level, bio, bg_url FROM users WHERE user_id = $1;',
                        [targetUserId]
                    );
                    const current = userRes.rows[0] || { level: 1, bio: 'Riding the Kuroshio current.', bg_url: null };

                    let nextBgUrl = current.bg_url;
                    let bgNote = '';

                    if (bgRaw.toLowerCase() === 'clear') {
                        nextBgUrl = null;
                        bgNote = 'Cleared custom background.';
                    } else if (bgRaw.length > 0) {
                        if ((current.level ?? 1) < 5) {
                            bgNote = '⚠️ Custom background image URLs unlock at **Level 5**.';
                        } else {
                            const validUrl = isValidHttpUrl(bgRaw);
                            if (validUrl) {
                                nextBgUrl = validUrl;
                                bgNote = 'Updated custom background URL.';
                            } else {
                                bgNote = '⚠️ Invalid URL — must start with `http://` or `https://`.';
                            }
                        }
                    }

                    const nextBio = bioVal.length > 0 ? bioVal : current.bio;

                    await db.query(
                        'UPDATE users SET bio = $1, bg_url = $2 WHERE user_id = $3;',
                        [nextBio, nextBgUrl, targetUserId]
                    );

                    await interaction.deferUpdate();
                    await refreshProfileEphemeral(interaction, targetUserId);
                    if (bgNote) {
                        await interaction.followUp({
                            content: bgNote,
                            flags: MessageFlags.Ephemeral,
                        });
                    }
                    return;
                }

                if (interaction.customId.startsWith('profile_submit_colors_')) {
                    const targetUserId = interaction.customId.replace('profile_submit_colors_', '');
                    if (targetUserId !== interaction.user.id) {
                        return interaction.reply({
                            content: '⛔ You can only edit your own profile colors.',
                            flags: MessageFlags.Ephemeral,
                        });
                    }

                    const curRes = await db.query(
                        `SELECT exp_bar_color, outline_color, text_color, username_color
                         FROM users WHERE user_id = $1;`,
                        [targetUserId]
                    );
                    const cur = curRes.rows[0] || {};

                    const expBar = isValidHex(interaction.fields.getTextInputValue('exp_bar_hex'))
                        || cur.exp_bar_color
                        || '#38bdf8';
                    const outline = isValidHex(interaction.fields.getTextInputValue('outline_hex'))
                        || cur.outline_color
                        || '#7dd3fc';
                    const text = isValidHex(interaction.fields.getTextInputValue('text_hex'))
                        || cur.text_color
                        || '#f8fafc';
                    const username = isValidHex(interaction.fields.getTextInputValue('username_hex'))
                        || cur.username_color
                        || '#ffffff';

                    await db.query(
                        `UPDATE users
                         SET exp_bar_color = $1, outline_color = $2, text_color = $3, username_color = $4
                         WHERE user_id = $5;`,
                        [expBar, outline, text, username, targetUserId]
                    );

                    await interaction.deferUpdate();
                    await refreshProfileEphemeral(interaction, targetUserId);
                    return;
                }
            }
        } catch (err) {
            console.error('❌ Error handling interaction:', err);
            const fallback = {
                content: '⚠️ Something went wrong while processing that interaction.',
                flags: MessageFlags.Ephemeral,
            };
            if (interaction.deferred || interaction.replied) {
                await interaction.followUp(fallback).catch(() => {});
            } else {
                await interaction.reply(fallback).catch(() => {});
            }
        }
    },
};