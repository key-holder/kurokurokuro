const {
    Events,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const { hasStaffRole } = require('../utils/staffCheck');

const JOIN_ROLE_ID = '1515732264766406827';
const PENDING_ROLE_ID = '1515733048467918880';
const VERIFIED_ROLE_ID = '1515705578410868917';
const REVIEW_CHANNEL_ID = '1515729311934582814';
const PING_ROLE_IDS = ['1515707159579590826', '1579403506941427823'];

const OPEN_MODAL_BUTTON_ID = 'verify_open_modal';
const VERIFY_MODAL_ID = 'verify_submit_modal';
const REASON_MODAL_PREFIX = 'verify_reason_modal:';

// Per-guild auto-accept state: guildId -> boolean
const autoAcceptByGuild = new Map();

// Pending submissions: applicantId -> { guildId, channelId, messageId, answers }
const pendingSubmissions = new Map();

function setAutoAccept(guildId, enabled) {
    autoAcceptByGuild.set(guildId, Boolean(enabled));
}

function isAutoAcceptEnabled(guildId) {
    return autoAcceptByGuild.get(guildId) === true;
}

async function grantVerifiedRole(member) {
    await member.roles.remove(PENDING_ROLE_ID).catch(() => {});
    await member.roles.remove(JOIN_ROLE_ID).catch(() => {});
    await member.roles.add(VERIFIED_ROLE_ID, 'Verification approved').catch(() => {});
}

async function rejectApplicantRole(member) {
    await member.roles.remove(PENDING_ROLE_ID).catch(() => {});
    await member.roles.add(JOIN_ROLE_ID, 'Verification rejected; restored join role').catch(() => {});
}

function buildReviewEmbed(applicant, answers, statusText = '⏳ Pending Staff Review', color = '#f59e0b', staffNote = null) {
    const embed = new EmbedBuilder()
        .setColor(color)
        .setTitle('📋 New Member Verification')
        .setDescription(`**Applicant:** ${applicant} (\`${applicant.id}\`)\n**Status:** ${statusText}`)
        .addFields(
            { name: '1. How did you find this server?', value: answers.q1 || 'N/A', inline: false },
            { name: '2. Hobbies or games enjoyed?', value: answers.q2 || 'N/A', inline: false },
            { name: '3. How do you treat others in chat?', value: answers.q3 || 'N/A', inline: false },
            { name: '4. What makes a server fun for you?', value: answers.q4 || 'N/A', inline: false },
            { name: '5. Vibe or community notes?', value: answers.q5 || 'N/A', inline: false }
        )
        .setTimestamp();

    if (staffNote) {
        embed.addFields({ name: 'Staff Note / Reason', value: staffNote, inline: false });
    }

    return embed;
}

function buildActionRows(applicantId, disabled = false) {
    const row1 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`verify_accept_no_reason:${applicantId}`)
            .setLabel('Accept')
            .setStyle(ButtonStyle.Success)
            .setDisabled(disabled),
        new ButtonBuilder()
            .setCustomId(`verify_accept_reason:${applicantId}`)
            .setLabel('Accept w/ Reason')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(disabled)
    );

    const row2 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`verify_reject_no_reason:${applicantId}`)
            .setLabel('Reject')
            .setStyle(ButtonStyle.Danger)
            .setDisabled(disabled),
        new ButtonBuilder()
            .setCustomId(`verify_reject_reason:${applicantId}`)
            .setLabel('Reject w/ Reason')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled)
    );

    return [row1, row2];
}

async function finalizeDecision({ interaction, guild, applicantId, approved, reason }) {
    const record = pendingSubmissions.get(applicantId);
    const member = await guild.members.fetch(applicantId).catch(() => null);

    if (approved) {
        if (member) await grantVerifiedRole(member);
        if (member) {
            await member
                .send(
                    reason
                        ? `✅ Your verification in **${guild.name}** was **approved**! Reason: ${reason}`
                        : `✅ Your verification in **${guild.name}** was **approved**! Welcome in.`
                )
                .catch(() => {});
        }
    } else {
        if (member) await rejectApplicantRole(member);
        if (member) {
            await member
                .send(
                    reason
                        ? `❌ Your verification in **${guild.name}** was **not approved**. Reason: ${reason}`
                        : `❌ Your verification in **${guild.name}** was **not approved**. Please review the rules and try again.`
                )
                .catch(() => {});
        }
    }

    pendingSubmissions.delete(applicantId);

    const reviewChannel =
        guild.channels.cache.get(REVIEW_CHANNEL_ID) ||
        (await guild.channels.fetch(REVIEW_CHANNEL_ID).catch(() => null));

    if (record?.messageId && reviewChannel?.isTextBased()) {
        const reviewMsg = await reviewChannel.messages
            .fetch(record.messageId)
            .catch(() => null);
        if (reviewMsg) {
            const statusLabel = approved
                ? `✅ Accepted by ${interaction.user}`
                : `❌ Rejected by ${interaction.user}`;
            const updatedEmbed = buildReviewEmbed(
                member?.user || { id: applicantId, toString: () => `<@${applicantId}>` },
                record.answers,
                statusLabel,
                approved ? '#22c55e' : '#ef4444',
                reason || (approved ? 'Approved without extra note' : 'Rejected without extra note')
            );
            await reviewMsg
                .edit({
                    embeds: [updatedEmbed],
                    components: buildActionRows(applicantId, true),
                })
                .catch(() => {});
        }
    }
}

module.exports = {
    name: Events.InteractionCreate,
    setAutoAccept,
    isAutoAcceptEnabled,

    async execute(interaction) {
        // 1. User clicks "Verify" on the panel -> open 5-question modal
        if (interaction.isButton() && interaction.customId === OPEN_MODAL_BUTTON_ID) {
            const modal = new ModalBuilder()
                .setCustomId(VERIFY_MODAL_ID)
                .setTitle('Member Verification (5 Questions)');

            const q1 = new TextInputBuilder()
                .setCustomId('q1')
                .setLabel('How did you find this server?')
                .setPlaceholder('Invite link, friend, bot list, event...')
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMaxLength(200);

            const q2 = new TextInputBuilder()
                .setCustomId('q2')
                .setLabel('What hobbies or games do you enjoy?')
                .setPlaceholder('Games, art, music, coding, anime...')
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMaxLength(200);

            const q3 = new TextInputBuilder()
                .setCustomId('q3')
                .setLabel('How do you treat others in chat?')
                .setPlaceholder('Share how you keep conversations friendly')
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMaxLength(200);

            const q4 = new TextInputBuilder()
                .setCustomId('q4')
                .setLabel('What makes a server fun for you?')
                .setPlaceholder('Chill VCs, mini-games, events, chats...')
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMaxLength(200);

            const q5 = new TextInputBuilder()
                .setCustomId('q5')
                .setLabel('Any vibe or community notes?')
                .setPlaceholder('Anything helpful for mods to know (no PII)')
                .setStyle(TextInputStyle.Paragraph)
                .setRequired(false)
                .setMaxLength(500);

            modal.addComponents(
                new ActionRowBuilder().addComponents(q1),
                new ActionRowBuilder().addComponents(q2),
                new ActionRowBuilder().addComponents(q3),
                new ActionRowBuilder().addComponents(q4),
                new ActionRowBuilder().addComponents(q5)
            );

            return interaction.showModal(modal);
        }

        // 2. User submits the 5-question verification modal
        if (interaction.isModalSubmit() && interaction.customId === VERIFY_MODAL_ID) {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const member = await interaction.guild.members
                .fetch(interaction.user.id)
                .catch(() => null);
            if (!member) {
                return interaction.editReply('⚠️ Could not find your member profile in this server.');
            }

            // Move from join role to pending role
            await member.roles.remove(JOIN_ROLE_ID).catch(() => {});
            await member.roles.add(PENDING_ROLE_ID, 'Submitted verification form').catch(() => {});

            if (isAutoAcceptEnabled(interaction.guildId)) {
                await grantVerifiedRole(member);
                return interaction.editReply(
                    '✅ Auto-accept is enabled — you are now verified!'
                );
            }

            const answers = {
                q1: interaction.fields.getTextInputValue('q1').trim(),
                q2: interaction.fields.getTextInputValue('q2').trim(),
                q3: interaction.fields.getTextInputValue('q3').trim(),
                q4: interaction.fields.getTextInputValue('q4').trim(),
                q5: (interaction.fields.getTextInputValue('q5') || '').trim() || 'None',
            };

            const reviewChannel =
                interaction.guild.channels.cache.get(REVIEW_CHANNEL_ID) ||
                (await interaction.guild.channels.fetch(REVIEW_CHANNEL_ID).catch(() => null));

            if (!reviewChannel || !reviewChannel.isTextBased()) {
                return interaction.editReply(
                    '⚠️ Your verification is pending, but the staff review channel could not be reached.'
                );
            }

            const pingLine = PING_ROLE_IDS.map((id) => `<@&${id}>`).join(' ');
            const reviewEmbed = buildReviewEmbed(interaction.user, answers);

            const sentMsg = await reviewChannel.send({
                content: pingLine,
                embeds: [reviewEmbed],
                components: buildActionRows(interaction.user.id, false),
                allowedMentions: { roles: PING_ROLE_IDS },
            });

            pendingSubmissions.set(interaction.user.id, {
                guildId: interaction.guildId,
                channelId: reviewChannel.id,
                messageId: sentMsg.id,
                answers,
            });

            return interaction.editReply(
                '📨 Your verification answers were sent to staff for review. Please wait while a Curator or Moderator checks them.'
            );
        }

        // 3. Staff clicks one of the four review buttons
        if (interaction.isButton()) {
            const parts = interaction.customId.split(':');
            const action = parts[0];
            const applicantId = parts[1];

            if (
                ![
                    'verify_accept_no_reason',
                    'verify_accept_reason',
                    'verify_reject_no_reason',
                    'verify_reject_reason',
                ].includes(action) ||
                !applicantId
            ) {
                return;
            }

            const isStaff = await hasStaffRole(interaction);
            if (!isStaff) {
                return interaction.reply({
                    content: '⛔ Only staff members can review verifications.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (action === 'verify_accept_reason' || action === 'verify_reject_reason') {
                const isAccept = action === 'verify_accept_reason';
                const modal = new ModalBuilder()
                    .setCustomId(`${REASON_MODAL_PREFIX}${isAccept ? 'accept' : 'reject'}:${applicantId}`)
                    .setTitle(isAccept ? 'Accept with Reason' : 'Reject with Reason');

                const reasonInput = new TextInputBuilder()
                    .setCustomId('decision_reason')
                    .setLabel(isAccept ? 'Reason for accepting' : 'Reason for rejecting')
                    .setPlaceholder('Enter a short, clear reason for the member')
                    .setStyle(TextInputStyle.Paragraph)
                    .setRequired(true)
                    .setMaxLength(500);

                modal.addComponents(new ActionRowBuilder().addComponents(reasonInput));
                return interaction.showModal(modal);
            }

            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const approved = action === 'verify_accept_no_reason';
            await finalizeDecision({
                interaction,
                guild: interaction.guild,
                applicantId,
                approved,
                reason: null,
            });

            return interaction.editReply(
                approved
                    ? `✅ Accepted <@${applicantId}> without a reason.`
                    : `❌ Rejected <@${applicantId}> without a reason.`
            );
        }

        // 4. Staff submits reason modal for Accept w/ Reason or Reject w/ Reason
        if (interaction.isModalSubmit() && interaction.customId.startsWith(REASON_MODAL_PREFIX)) {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const [, decisionType, applicantId] = interaction.customId.split(':');
            const reason = interaction.fields.getTextInputValue('decision_reason').trim();
            const approved = decisionType === 'accept';

            await finalizeDecision({
                interaction,
                guild: interaction.guild,
                applicantId,
                approved,
                reason,
            });

            return interaction.editReply(
                approved
                    ? `✅ Accepted <@${applicantId}> with reason: ${reason}`
                    : `❌ Rejected <@${applicantId}> with reason: ${reason}`
            );
        }
    },
};