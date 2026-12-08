const {
    EmbedBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
} = require('discord.js');

function buildVcControlPanel(ownerId) {
    const embed = new EmbedBuilder()
        .setTitle('🌊 Welcome to your temporary voice channel')
        .setDescription(
            [
                `Current Owner: <@${ownerId}>`,
                'Control your room using the menus and buttons below:',
                '• **Channel Settings** — rename, user limit, VC status, lock/unlock',
                '• **Channel Permissions** — kick, mute/unmute, deafen/undeafen, pass ownership, grant/revoke panel access',
                '• Typing pop-ups and menus reply **privately (ephemeral)**',
            ].join('\n')
        )
        .setColor(0x1d9bf0);

    const settingsSelect = new StringSelectMenuBuilder()
        .setCustomId('vc_menu_settings')
        .setPlaceholder('Change channel settings')
        .addOptions([
            {
                label: 'Rename Channel',
                description: 'Open a typing pop-up to rename this VC',
                value: 'rename',
                emoji: '✏️',
            },
            {
                label: 'User Limit',
                description: 'Set max users (0 = unlimited, 1–99)',
                value: 'limit',
                emoji: '👥',
            },
            {
                label: 'VC Status',
                description: 'Set or clear the voice channel status text',
                value: 'status',
                emoji: '💬',
            },
            {
                label: 'Lock VC',
                description: 'Prevent @everyone from connecting',
                value: 'lock',
                emoji: '🔒',
            },
            {
                label: 'Unlock VC',
                description: 'Allow @everyone to connect again',
                value: 'unlock',
                emoji: '🔓',
            },
        ]);

    const permissionsSelect = new StringSelectMenuBuilder()
        .setCustomId('vc_menu_permissions')
        .setPlaceholder('Change channel permissions')
        .addOptions([
            {
                label: 'Kick User',
                description: 'Disconnect a member from this VC',
                value: 'kick',
                emoji: '👢',
            },
            {
                label: 'Mute / Unmute User',
                description: 'Toggle server mute for a member in this VC',
                value: 'mute',
                emoji: '🔇',
            },
            {
                label: 'Deafen / Undeafen User',
                description: 'Toggle server deafen for a member in this VC',
                value: 'deafen',
                emoji: '🎧',
            },
            {
                label: 'Pass Ownership',
                description: 'Transfer room ownership to another member',
                value: 'transfer',
                emoji: '👑',
            },
            {
                label: 'Grant / Revoke Panel Access',
                description: 'Toggle customization panel access for a member',
                value: 'access',
                emoji: '🔑',
            },
        ]);

    const buttonRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('vc_btn_clear_status')
            .setLabel('Clear Status')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('vc_btn_info')
            .setLabel('Room Info')
            .setStyle(ButtonStyle.Primary)
    );

    return {
        embeds: [embed],
        components: [
            new ActionRowBuilder().addComponents(settingsSelect),
            new ActionRowBuilder().addComponents(permissionsSelect),
            buttonRow,
        ],
    };
}

module.exports = { buildVcControlPanel };