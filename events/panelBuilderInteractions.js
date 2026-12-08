const { Events, MessageFlags } = require('discord.js');
const db = require('../db');

module.exports = {
    name: Events.InteractionCreate,
    async execute(interaction) {
        try {
            if (interaction.isButton() && interaction.customId.startsWith('panel_ephem_info:')) {
                const [, panelIdRaw, idxRaw] = interaction.customId.split(':');
                const panelId = Number(panelIdRaw);
                const idx = Number(idxRaw);

                const res = await db.query(
                    'SELECT info_buttons FROM panel_embeds WHERE id = $1 AND guild_id = $2;',
                    [panelId, interaction.guildId]
                );
                const item = Array.isArray(res.rows[0]?.info_buttons)
                    ? res.rows[0].info_buttons[idx]
                    : null;

                return interaction.reply({
                    content: item ? `ℹ️ **${item.label}**\n${item.text}` : 'ℹ️ No info available.',
                    flags: MessageFlags.Ephemeral,
                });
            }
        } catch (err) {
            console.error('[panelBuilderInteractions] Error:', err);
            if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
                await interaction.reply({
                    content: '⚠️ Could not load that info button.',
                    flags: MessageFlags.Ephemeral,
                }).catch(() => {});
            }
        }
    },
};