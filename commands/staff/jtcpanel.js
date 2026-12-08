const {
    SlashCommandBuilder,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} = require('discord.js');
const db = require('../../db');
const { hasStaffRole } = require('../../utils/staffCheck');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('jtcpanel')
        .setDescription('[MOD]: spawn, refresh, or remove the Join To Create VC lobby.'),

    async execute(interaction) {
        if (!hasStaffRole(interaction)) {
            return interaction.reply({
                content: '⛔ Access denied. Only **@Admin** or **@Curator** can manage Join To Create.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const res = await db.query(
            'SELECT lobby_channel_id FROM jtc_settings WHERE guild_id = $1;',
            [interaction.guildId]
        );
        const currentLobby = res.rows[0]?.lobby_channel_id;

        const embed = new EmbedBuilder()
            .setTitle('🛡️ Kuroshio — Join To Create Manager')
            .setDescription(
                currentLobby
                    ? `Active Lobby: <#${currentLobby}>\nChoose an action below:`
                    : 'No Join To Create lobby is active.\nClick **Spawn JTC** to create one.'
            )
            .setColor(0x0f766e);

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('staff_jtc_spawn')
                .setLabel('Spawn JTC')
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId('staff_jtc_refresh')
                .setLabel('Refresh JTC')
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId('staff_jtc_disable')
                .setLabel('Remove JTC')
                .setStyle(ButtonStyle.Danger)
        );

        await interaction.reply({
            embeds: [embed],
            components: [row],
            flags: MessageFlags.Ephemeral,
        });
    },
};