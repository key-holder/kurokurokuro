const {
    SlashCommandBuilder,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} = require('discord.js');
const { hasStaffRole } = require('../../utils/staffCheck');

const REPORT_PANEL_CHANNEL_ID = '1579429459046441052';

module.exports = {
    data: new SlashCommandBuilder()
        .setName('report-panel')
        .setDescription('[MOD]: summon the report ticket post box in the report channel.'),

    async execute(interaction) {
        const isStaff = await hasStaffRole(interaction);
        if (!isStaff) {
            return interaction.reply({
                content: '⛔ Only staff members can use `/report-panel`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const panelChannel =
            interaction.guild.channels.cache.get(REPORT_PANEL_CHANNEL_ID) ||
            (await interaction.guild.channels.fetch(REPORT_PANEL_CHANNEL_ID).catch(() => null));

        if (!panelChannel || !panelChannel.isTextBased()) {
            return interaction.editReply(
                `⚠️ Could not find report panel channel \`${REPORT_PANEL_CHANNEL_ID}\`.`
            );
        }

        const panelEmbed = new EmbedBuilder()
            .setColor('#3b82f6')
            .setTitle('📩 Submit a Report Ticket')
            .setDescription(
                [
                    'Click **Report** below to open the report form.',
                    '',
                    '**What to put in the form:**',
                    '• **Reason:** A short summary of what happened or why you are reporting.',
                    '• **Details:** Relevant context, usernames/IDs, timestamps, or what occurred.',
                    '',
                    '⚠️ **Please take reports seriously — any joke report will result in a warning.**',
                ].join('\n')
            )
            .setTimestamp();

        const reportButtonRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('report_ticket_open')
                .setLabel('Report')
                .setStyle(ButtonStyle.Danger)
                .setEmoji('🚨')
        );

        await panelChannel.send({
            embeds: [panelEmbed],
            components: [reportButtonRow],
        });

        return interaction.editReply(
            `✅ Posted the report ticket box in ${panelChannel}.`
        );
    },
};