const {
    SlashCommandBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    ChannelSelectMenuBuilder,
    ChannelType,
    MessageFlags,
} = require('discord.js');
const db = require('../../db');
const { hasStaffRole } = require('../../utils/staffCheck');

const TEMPLATES = {
    house_rules: {
        title: 'HOUSE RULES',
        color: '#dc2626',
        description: [
            '**1. Be Respectful**',
            '> • Treat all members with respect.',
            '> • No **harassment, bullying, hate speech, or discrimination**.',
            '',
            '**2. No Spamming**',
            '> • Avoid excessive messages, emojis, mentions, or repeated content.',
            '> • Do not flood channels with unnecessary messages.',
            '',
            '**3. Keep Content Appropriate**',
            '> • No **NSFW, graphic, or offensive** content.',
            '> • Follow Discord\'s Terms of Service and Community Guidelines.',
            '',
            '**4. Use Channels Correctly**',
            '> • Keep discussions in their designated channels.',
            '> • Read channel descriptions before posting.',
            '',
            '**5. No Advertising**',
            '> • Do not promote servers, social media, products, or services without staff approval.',
        ].join('\n'),
        footerText: 'Kuroshio Server Guidelines',
    },
    announcement: {
        title: 'SERVER ANNOUNCEMENT',
        color: '#38bdf8',
        description: [
            'Welcome to a fresh update from the staff team.',
            '',
            '• Pick your roles and check info tabs below.',
            '• Reach out to staff if you need help.',
        ].join('\n'),
        footerText: 'Kuroshio Announcements',
    },
};

module.exports = {
    TEMPLATES,
    data: new SlashCommandBuilder()
        .setName('panel-builder')
        .setDescription('[MOD]: Open the pop-up panel builder, access saved panels, spawn in channels, or delete.')
        .addStringOption((o) =>
            o
                .setName('name')
                .setDescription('Panel name to create or edit (default: main-panel)')
                .setRequired(false)
        )
        .addStringOption((o) =>
            o
                .setName('template')
                .setDescription('Starting template if new')
                .setRequired(false)
                .addChoices(
                    { name: 'House Rules', value: 'house_rules' },
                    { name: 'Announcement', value: 'announcement' }
                )
        )
        .addBooleanOption((o) =>
            o
                .setName('list_saved')
                .setDescription('Set True to open the access list of existing panels (spawn, preview, delete)')
                .setRequired(false)
        ),

    async execute(interaction) {
        const isStaff = await hasStaffRole(interaction);
        if (!isStaff) {
            return interaction.reply({
                content: '⛔ Only staff members can use `/panel-builder`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        if (interaction.options.getBoolean('list_saved')) {
            const res = await db.query(
                `SELECT id, name, status, channel_id, color, role_categories, info_buttons, updated_at
                 FROM panel_embeds
                 WHERE guild_id = $1
                 ORDER BY updated_at DESC
                 LIMIT 25;`,
                [interaction.guildId]
            );

            if (!res.rows.length) {
                return interaction.reply({
                    content: '📭 No saved panels yet. Run `/panel-builder` to open the pop-up builder.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            const lines = res.rows.map((r, i) => {
                const cats = Array.isArray(r.role_categories) ? r.role_categories.length : 0;
                const infos = Array.isArray(r.info_buttons) ? r.info_buttons.length : 0;
                const ch = r.channel_id ? `<#${r.channel_id}>` : 'Not spawned';
                return `**${i + 1}. \`${r.name}\`** — \`${r.status}\` • ${ch} • \`${r.color}\` • ${cats} role cat(s) • ${infos}/5 info btn(s)`;
            });

            const panelSelect = new StringSelectMenuBuilder()
                .setCustomId('pb_access_select')
                .setPlaceholder('Select an existing panel to manage...')
                .addOptions(
                    res.rows.map((r) => ({
                        label: r.name.slice(0, 100),
                        value: r.name.slice(0, 100),
                        description: `${r.status} • ${r.color}`,
                    }))
                );

            const channelSelect = new ChannelSelectMenuBuilder()
                .setCustomId('pb_access_spawn_channel')
                .setPlaceholder('Pick a channel to spawn the selected panel...')
                .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);

            const actionRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId('pb_access_preview')
                    .setLabel('Preview Selected')
                    .setStyle(ButtonStyle.Secondary),
                new ButtonBuilder()
                    .setCustomId('pb_access_spawn_here')
                    .setLabel('Spawn Here')
                    .setStyle(ButtonStyle.Success),
                new ButtonBuilder()
                    .setCustomId('pb_access_delete')
                    .setLabel('Delete Panel')
                    .setStyle(ButtonStyle.Danger)
            );

            return interaction.reply({
                content: `📚 **Existing Panels Access List**\n${lines.join('\n')}\n\n*Pick a panel below, then choose a channel to spawn it, preview it, or delete it.*`,
                components: [
                    new ActionRowBuilder().addComponents(panelSelect),
                    new ActionRowBuilder().addComponents(channelSelect),
                    actionRow,
                ],
                flags: MessageFlags.Ephemeral,
            });
        }

        const name = (interaction.options.getString('name') || 'main-panel').trim().toLowerCase();
        const tplKey = interaction.options.getString('template') || 'house_rules';
        const tpl = TEMPLATES[tplKey] || TEMPLATES.house_rules;

        const existing = await db.query(
            'SELECT * FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
            [interaction.guildId, name]
        );
        const row = existing.rows[0];

        const modal = new ModalBuilder()
            .setCustomId(`pb_main_modal:${name}`)
            .setTitle(`Panel Builder — ${name.slice(0, 28)}`);

        const titleInput = new TextInputBuilder()
            .setCustomId('pb_title')
            .setLabel('Panel Title')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setValue((row?.title || tpl.title).slice(0, 256));

        const colorInput = new TextInputBuilder()
            .setCustomId('pb_color')
            .setLabel('Hex Color (e.g. #dc2626)')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setValue((row?.color || tpl.color).slice(0, 16));

        const topBannerInput = new TextInputBuilder()
            .setCustomId('pb_top_banner')
            .setLabel('Upper Banner URL (or "off" to disable)')
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setPlaceholder('https://... or off')
            .setValue((row?.top_banner_url || '').slice(0, 500));

        const bottomBannerInput = new TextInputBuilder()
            .setCustomId('pb_bottom_banner')
            .setLabel('Lower Banner URL (or "off" to disable)')
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setPlaceholder('https://... or off')
            .setValue((row?.bottom_banner_url || '').slice(0, 500));

        const descInput = new TextInputBuilder()
            .setCustomId('pb_description')
            .setLabel('Panel Body Text')
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
            .setValue((row?.description || tpl.description).slice(0, 4000));

        modal.addComponents(
            new ActionRowBuilder().addComponents(titleInput),
            new ActionRowBuilder().addComponents(colorInput),
            new ActionRowBuilder().addComponents(topBannerInput),
            new ActionRowBuilder().addComponents(bottomBannerInput),
            new ActionRowBuilder().addComponents(descInput)
        );

        return interaction.showModal(modal);
    },
};