const {
    Events,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    UserSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');

const REPORT_DEST_CHANNEL_ID = '1515703342536589403';
const REPORT_PING_ROLE_IDS = [
    '1515707159579590826',
    '1579403506941427823',
];

const OPEN_BUTTON_ID = 'report_ticket_open';
const USER_SELECT_ID = 'report_user_select';
const CONTINUE_BUTTON_ID = 'report_continue_modal';
const MODAL_ID = 'report_ticket_modal';
const REASON_INPUT_ID = 'report_reason_input';
const DETAILS_INPUT_ID = 'report_details_input';

const draftSelections = new Map();

module.exports = {
    name: Events.InteractionCreate,
    async execute(interaction) {
        if (interaction.isButton() && interaction.customId === OPEN_BUTTON_ID) {
            draftSelections.set(interaction.user.id, []);

            const userSelect = new UserSelectMenuBuilder()
                .setCustomId(USER_SELECT_ID)
                .setPlaceholder('Select one or more users to report (optional)')
                .setMinValues(1)
                .setMaxValues(5);

            const continueButton = new ButtonBuilder()
                .setCustomId(CONTINUE_BUTTON_ID)
                .setLabel('Continue to Form')
                .setStyle(ButtonStyle.Danger);

            return interaction.reply({
                content:
                    'Select the user(s) involved below (1–5), then click **Continue to Form**. Joke reports will result in a warning.',
                components: [
                    new ActionRowBuilder().addComponents(userSelect),
                    new ActionRowBuilder().addComponents(continueButton),
                ],
                flags: MessageFlags.Ephemeral,
            });
        }

        if (interaction.isUserSelectMenu() && interaction.customId === USER_SELECT_ID) {
            draftSelections.set(interaction.user.id, interaction.values);

            const mentions = interaction.values.map((id) => `<@${id}>`).join(', ');
            return interaction.update({
                content: `Selected user(s): ${mentions}\nClick **Continue to Form** to enter your reason and details. Joke reports will result in a warning.`,
            });
        }

        if (interaction.isButton() && interaction.customId === CONTINUE_BUTTON_ID) {
            const modal = new ModalBuilder()
                .setCustomId(MODAL_ID)
                .setTitle('Submit a Report');

            const reasonInput = new TextInputBuilder()
                .setCustomId(REASON_INPUT_ID)
                .setLabel('Reason (Short summary, no jokes)')
                .setPlaceholder('e.g., Harassment, spam, rule violation')
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMaxLength(200);

            const detailsInput = new TextInputBuilder()
                .setCustomId(DETAILS_INPUT_ID)
                .setLabel('Details (Who, what happened, when)')
                .setPlaceholder('Include channel/time and context. Joke reports = warning.')
                .setStyle(TextInputStyle.Paragraph)
                .setRequired(true)
                .setMaxLength(2000);

            modal.addComponents(
                new ActionRowBuilder().addComponents(reasonInput),
                new ActionRowBuilder().addComponents(detailsInput)
            );

            return interaction.showModal(modal);
        }

        if (interaction.isModalSubmit() && interaction.customId === MODAL_ID) {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const reason = interaction.fields.getTextInputValue(REASON_INPUT_ID).trim();
            const details = interaction.fields.getTextInputValue(DETAILS_INPUT_ID).trim();
            const selectedIds = draftSelections.get(interaction.user.id) || [];
            draftSelections.delete(interaction.user.id);

            const destChannel =
                interaction.guild?.channels.cache.get(REPORT_DEST_CHANNEL_ID) ||
                (await interaction.guild?.channels
                    .fetch(REPORT_DEST_CHANNEL_ID)
                    .catch(() => null));

            if (!destChannel || !destChannel.isTextBased()) {
                return interaction.editReply(
                    '⚠️ Could not deliver your report because the staff report channel is unavailable.'
                );
            }

            const reportedUsersText = selectedIds.length
                ? selectedIds.map((id) => `<@${id}> (\`${id}\`)`).join('\n')
                : 'None selected';

            const rolePingLine = REPORT_PING_ROLE_IDS.map((id) => `<@&${id}>`).join(' ');

            const ticketEmbed = new EmbedBuilder()
                .setColor('#ef4444')
                .setTitle('🚨 New Report Ticket')
                .addFields(
                    {
                        name: 'Reported By',
                        value: `${interaction.user} (\`${interaction.user.id}\`)`,
                        inline: false,
                    },
                    {
                        name: 'Reported User(s)',
                        value: reportedUsersText,
                        inline: false,
                    },
                    {
                        name: 'Reason',
                        value: reason || 'Not provided',
                        inline: false,
                    },
                    {
                        name: 'Details',
                        value: details.slice(0, 1024),
                        inline: false,
                    }
                )
                .setTimestamp();

            await destChannel.send({
                content: rolePingLine,
                embeds: [ticketEmbed],
                allowedMentions: {
                    roles: REPORT_PING_ROLE_IDS,
                },
            });

            return interaction.editReply(
                '✅ Your report has been sent to staff. Thank you for taking reports seriously.'
            );
        }
    },
};