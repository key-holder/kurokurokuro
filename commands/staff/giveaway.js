const {
    SlashCommandBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    MessageFlags,
} = require('discord.js');
const db = require('../../db');
const { hasStaffRole } = require('../../utils/staffCheck');

function getGiveawayManager() {
    return require('../../events/giveawayEventManager');
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('giveaway')
        .setDescription('[MOD]: Create, end, or reroll customizable giveaways.')
        .addSubcommand((sub) =>
            sub
                .setName('create')
                .setDescription('[MOD]: Open the giveaway builder modal (title, prize, description, footnote, sponsor & roles)')
        )
        .addSubcommand((sub) =>
            sub
                .setName('end')
                .setDescription('[MOD]: End an active giveaway by name from a dropdown, by ID, or end all active giveaways')
                .addIntegerOption((o) =>
                    o.setName('id').setDescription('Optional Giveaway ID (leave blank to pick by name)').setRequired(false)
                )
                .addBooleanOption((o) =>
                    o.setName('all').setDescription('Set True to end ALL active giveaways in this server').setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('reroll')
                .setDescription('[MOD]: Pick new winner(s) for an ended giveaway by ID or from active/recent list')
                .addIntegerOption((o) =>
                    o.setName('id').setDescription('Optional Giveaway ID').setRequired(false)
                )
        ),

    async execute(interaction) {
        const isStaff = await hasStaffRole(interaction);
        if (!isStaff) {
            return interaction.reply({
                content: '⛔ Only staff members can manage giveaways.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const sub = interaction.options.getSubcommand();

        if (sub === 'create') {
            const modal = new ModalBuilder()
                .setCustomId('gw_create_modal')
                .setTitle('Giveaway Builder');

            const titlePrizeInput = new TextInputBuilder()
                .setCustomId('gw_title_prize')
                .setLabel('Title | Prize (e.g. Drop | Welkin)')
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMaxLength(250);

            const durationWinnersInput = new TextInputBuilder()
                .setCustomId('gw_duration_winners')
                .setLabel('Duration | Winners | Hex (1h | 1 | #38bdf8)')
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setValue('1h | 1 | #38bdf8');

            const imageInput = new TextInputBuilder()
                .setCustomId('gw_image')
                .setLabel('Image URL | Mode (corner or full)')
                .setStyle(TextInputStyle.Short)
                .setRequired(false)
                .setPlaceholder('https://... | corner  (or full)');

            const descInput = new TextInputBuilder()
                .setCustomId('gw_desc')
                .setLabel('Description')
                .setStyle(TextInputStyle.Paragraph)
                .setRequired(false)
                .setMaxLength(2000)
                .setPlaceholder('Click Join Giveaway below to enter!');

            const footerInput = new TextInputBuilder()
                .setCustomId('gw_footer')
                .setLabel('Footnote')
                .setStyle(TextInputStyle.Short)
                .setRequired(false)
                .setMaxLength(300)
                .setPlaceholder('Optional footnote at the bottom');

            modal.addComponents(
                new ActionRowBuilder().addComponents(titlePrizeInput),
                new ActionRowBuilder().addComponents(durationWinnersInput),
                new ActionRowBuilder().addComponents(imageInput),
                new ActionRowBuilder().addComponents(descInput),
                new ActionRowBuilder().addComponents(footerInput)
            );

            return interaction.showModal(modal);
        }

        const { finalizeGiveawayById, rerollGiveawayById } = getGiveawayManager();

        if (sub === 'end') {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const endAll = interaction.options.getBoolean('all') === true;
            const id = interaction.options.getInteger('id');

            if (endAll) {
                const activeRes = await db.query(
                    `SELECT id FROM giveaways
                     WHERE guild_id = $1 AND status = 'active'
                     ORDER BY id ASC;`,
                    [interaction.guildId]
                );

                if (!activeRes.rows.length) {
                    return interaction.editReply('ℹ️ There are no active giveaways in this server.');
                }

                let endedCount = 0;
                for (const row of activeRes.rows) {
                    const ended = await finalizeGiveawayById(interaction.client, row.id);
                    if (ended) endedCount++;
                }

                return interaction.editReply(`✅ Ended **${endedCount}** active giveaway(s) and posted results.`);
            }

            if (typeof id === 'number') {
                const res = await db.query(
                    'SELECT * FROM giveaways WHERE id = $1 AND guild_id = $2;',
                    [id, interaction.guildId]
                );
                const gw = res.rows[0];
                if (!gw) {
                    return interaction.editReply(`⚠️ Giveaway \`#${id}\` not found.`);
                }
                if (gw.status === 'ended') {
                    return interaction.editReply(`ℹ️ Giveaway \`#${id}\` has already ended.`);
                }

                await finalizeGiveawayById(interaction.client, gw.id);
                return interaction.editReply(`✅ Ended giveaway **${gw.title || gw.prize}** and posted results.`);
            }

            const activeList = await db.query(
                `SELECT id, title, prize
                 FROM giveaways
                 WHERE guild_id = $1 AND status = 'active'
                 ORDER BY id DESC
                 LIMIT 24;`,
                [interaction.guildId]
            );

            if (!activeList.rows.length) {
                return interaction.editReply('ℹ️ There are no active giveaways to end right now.');
            }

            const options = [
                {
                    label: '🛑 End ALL Active Giveaways',
                    value: 'ALL',
                    description: `Finalize all ${activeList.rows.length} active giveaway(s) in this server`,
                },
                ...activeList.rows.map((g) => {
                    const giveawayName = String(g.title || g.prize || 'Giveaway').trim();
                    return {
                        label: giveawayName.slice(0, 100),
                        value: String(g.id),
                        description: `Prize: ${String(g.prize || giveawayName).slice(0, 90)}`,
                    };
                }),
            ];

            const selectMenu = new StringSelectMenuBuilder()
                .setCustomId('gw_end_pick')
                .setPlaceholder('Scroll and select a giveaway by name...')
                .addOptions(options);

            return interaction.editReply({
                content: '📋 **Select an active giveaway by name to end (or End ALL):**',
                components: [new ActionRowBuilder().addComponents(selectMenu)],
            });
        }

        if (sub === 'reroll') {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const id = interaction.options.getInteger('id');
            if (typeof id !== 'number') {
                return interaction.editReply('⚠️ Provide a giveaway ID to reroll (e.g. `/giveaway reroll id:1`).');
            }
            const result = await rerollGiveawayById(interaction.client, id, interaction.guildId);
            return interaction.editReply(result.message);
        }
    },
};