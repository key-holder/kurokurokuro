const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    MessageFlags,
} = require('discord.js');
const { hasStaffRole } = require('../../utils/staffCheck');

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
const OLD_DELETE_DELAY_MS = 300;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('purge')
        .setDescription('[MOD]: delete recent messages, including ones older than 14 days.')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .addIntegerOption((opt) =>
            opt
                .setName('amount')
                .setDescription('Number of messages to check (1 - 100)')
                .setMinValue(1)
                .setMaxValue(1000)
                .setRequired(true)
        ),

    async execute(interaction) {
        const isStaff = await hasStaffRole(interaction);
        if (!isStaff) {
            return interaction.reply({
                content: '⛔ Only staff members can use `/purge`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const amount = interaction.options.getInteger('amount', true);
        const channel = interaction.channel;

        if (!channel || !channel.isTextBased() || channel.isDMBased()) {
            return interaction.reply({
                content: '⚠️ This command can only be used in a server text or thread channel.',
                flags: MessageFlags.Ephemeral,
            });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const fetched = await channel.messages.fetch({ limit: amount });
        if (!fetched.size) {
            return interaction.editReply('ℹ️ No messages found to delete.');
        }

        const now = Date.now();
        const recentMessages = [];
        const oldMessages = [];

        for (const [, msg] of fetched) {
            if (!msg.deletable) continue;
            if (now - msg.createdTimestamp < FOURTEEN_DAYS_MS) {
                recentMessages.push(msg);
            } else {
                oldMessages.push(msg);
            }
        }

        let deletedCount = 0;

        if (recentMessages.length > 0) {
            const bulkDeleted = await channel
                .bulkDelete(recentMessages, true)
                .catch(() => null);
            deletedCount += bulkDeleted ? bulkDeleted.size : 0;
        }

        for (const oldMsg of oldMessages) {
            const ok = await oldMsg
                .delete()
                .then(() => true)
                .catch(() => false);
            if (ok) {
                deletedCount += 1;
            }
            await sleep(OLD_DELETE_DELAY_MS);
        }

        return interaction.editReply(
            `🧹 Deleted **${deletedCount}** message(s) (including **${oldMessages.length}** over 14 days old).`
        );
    },
};