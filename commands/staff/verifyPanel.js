const {
    SlashCommandBuilder,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    MessageFlags,
} = require('discord.js');
const { hasStaffRole } = require('../../utils/staffCheck');
const { setAutoAccept, isAutoAcceptEnabled } = require('../../events/verificationHandler');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('verify-panel')
        .setDescription('[MOD]: summon the verification box or toggle auto-accept.')
        .addSubcommand((sub) =>
            sub
                .setName('summon')
                .setDescription('Post the member verification box in a channel.')
                .addChannelOption((opt) =>
                    opt
                        .setName('channel')
                        .setDescription('Target channel (defaults to current channel)')
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('auto-accept')
                .setDescription('Turn automatic verification approval ON or OFF.')
                .addStringOption((opt) =>
                    opt
                        .setName('state')
                        .setDescription('Choose ON or OFF')
                        .setRequired(true)
                        .addChoices(
                            { name: 'ON', value: 'on' },
                            { name: 'OFF', value: 'off' }
                        )
                )
        ),

    async execute(interaction) {
        const isStaff = await hasStaffRole(interaction);
        if (!isStaff) {
            return interaction.reply({
                content: '⛔ Only staff members can use `/verify-panel`.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const subcommand = interaction.options.getSubcommand(true);

        if (subcommand === 'auto-accept') {
            const state = interaction.options.getString('state', true);
            const enabled = state === 'on';
            setAutoAccept(interaction.guildId, enabled);

            return interaction.reply({
                content: enabled
                    ? '✅ **Auto-Accept Verifications** is now **ON** for this server.'
                    : '🛑 **Auto-Accept Verifications** is now **OFF** (applications go to staff review).',
                flags: MessageFlags.Ephemeral,
            });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const targetChannel =
            interaction.options.getChannel('channel', false) || interaction.channel;

        if (!targetChannel || !targetChannel.isTextBased()) {
            return interaction.editReply('⚠️ Please pick a valid text channel.');
        }

        const autoStatus = isAutoAcceptEnabled(interaction.guildId) ? 'ON' : 'OFF';

        const panelEmbed = new EmbedBuilder()
            .setColor('#38bdf8')
            .setTitle('✅ Member Verification')
            .setDescription(
                [
                    'Welcome! Click **Verify** below and answer **5 quick questions** so staff can confirm you are a friendly human member.',
                    '',
                    '• No personal or sensitive info is asked.',
                    '• Keep your answers genuine and respectful.',
                ].join('\n')
            )
            .setFooter({ text: `Auto-Accept: ${autoStatus}` })
            .setTimestamp();

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('verify_open_modal')
                .setLabel('Verify')
                .setStyle(ButtonStyle.Success)
                .setEmoji('📝')
        );

        await targetChannel.send({
            embeds: [panelEmbed],
            components: [row],
        });

        return interaction.editReply(`✅ Summoned the verification box in ${targetChannel}.`);
    },
};