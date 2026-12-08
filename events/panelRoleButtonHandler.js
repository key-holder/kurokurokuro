const { Events, MessageFlags } = require('discord.js');

const PREFIX = 'panel_role_toggle:';

module.exports = {
    name: Events.InteractionCreate,
    async execute(interaction) {
        if (!interaction.isButton() || !interaction.customId.startsWith(PREFIX)) {
            return;
        }

        const roleId = interaction.customId.slice(PREFIX.length);
        const member = await interaction.guild?.members.fetch(interaction.user.id).catch(() => null);
        const role = interaction.guild?.roles.cache.get(roleId) || (await interaction.guild?.roles.fetch(roleId).catch(() => null));

        if (!member || !role) {
            return interaction.reply({
                content: '⚠️ Could not find that role or member.',
                flags: MessageFlags.Ephemeral,
            });
        }

        try {
            if (member.roles.cache.has(role.id)) {
                await member.roles.remove(role.id, 'Removed via panel role button');
                return interaction.reply({
                    content: `➖ Removed **${role.name}**.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            await member.roles.add(role.id, 'Added via panel role button');
            return interaction.reply({
                content: `➕ Added **${role.name}**.`,
                flags: MessageFlags.Ephemeral,
            });
        } catch (err) {
            console.error('Error toggling panel role:', err);
            return interaction.reply({
                content: '⚠️ I could not update that role.',
                flags: MessageFlags.Ephemeral,
            });
        }
    },
};