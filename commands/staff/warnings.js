const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const db = require('../../db');
const { hasStaffRole } = require('../../utils/staffCheck');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('warnings')
        .setDescription('[MOD]: inspect or clear a user’s warning history.')
        .addSubcommand((sub) =>
            sub
                .setName('history')
                .setDescription('[MOD]: View a user’s warning history and clean status.')
                .addUserOption((opt) =>
                    opt
                        .setName('user')
                        .setDescription('Member to inspect')
                        .setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('clear')
                .setDescription('Clear all warnings or a single warning ID for a user.')
                .addUserOption((opt) =>
                    opt
                        .setName('user')
                        .setDescription('Member whose warnings to clear')
                        .setRequired(true)
                )
                .addIntegerOption((opt) =>
                    opt
                        .setName('warning_id')
                        .setDescription('Optional specific warning ID to remove (omit to clear all)')
                        .setRequired(false)
                )
        ),

    async execute(interaction) {
        const isStaff = await hasStaffRole(interaction);
        if (!isStaff) {
            return interaction.reply({
                content: '⛔ Only staff members can use `/warnings`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const sub = interaction.options.getSubcommand();
        const targetUser = interaction.options.getUser('user', true);

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        if (sub === 'clear') {
            const warningId = interaction.options.getInteger('warning_id', false);
            if (typeof warningId === 'number') {
                const del = await db.query(
                    'DELETE FROM user_warnings WHERE id = $1 AND guild_id = $2 AND user_id = $3 RETURNING id;',
                    [warningId, interaction.guildId, targetUser.id]
                );
                if (del.rowCount === 0) {
                    return interaction.editReply(
                        `⚠️ Warning #${warningId} was not found for <@${targetUser.id}>.`
                    );
                }
                return interaction.editReply(
                    `🧹 Removed warning **#${warningId}** for <@${targetUser.id}>.`
                );
            }

            await db.query(
                'DELETE FROM user_warnings WHERE guild_id = $1 AND user_id = $2;',
                [interaction.guildId, targetUser.id]
            );
            return interaction.editReply(
                `🧹 Cleared all warnings for <@${targetUser.id}>. Their record is now **Clean ✅**.`
            );
        }

        const rowsRes = await db.query(
            `SELECT id, moderator_id, reason, created_at
             FROM user_warnings
             WHERE guild_id = $1 AND user_id = $2
             ORDER BY created_at DESC
             LIMIT 15;`,
            [interaction.guildId, targetUser.id]
        );

        const rows = rowsRes.rows;
        if (rows.length === 0) {
            const cleanEmbed = new EmbedBuilder()
                .setColor('#22c55e')
                .setTitle(`✅ Clean Record — ${targetUser.tag}`)
                .setDescription(`<@${targetUser.id}> has **no warnings** on record. Status: **Clean**.`);

            return interaction.editReply({ embeds: [cleanEmbed] });
        }

        const lines = rows.map((r) => {
            const unix = Math.floor(new Date(r.created_at).getTime() / 1000);
            return `**#${r.id}** • <t:${unix}:d> • By <@${r.moderator_id}>\n> ${r.reason}`;
        });

        const historyEmbed = new EmbedBuilder()
            .setColor('#f59e0b')
            .setTitle(`📋 Warning History — ${targetUser.tag}`)
            .setDescription(
                `Status: **Not Clean (${rows.length} logged)**\n\n${lines.join('\n\n')}`
            );

        return interaction.editReply({ embeds: [historyEmbed] });
    },
};