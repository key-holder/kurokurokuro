const {
    SlashCommandBuilder,
    AttachmentBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} = require('discord.js');
const db = require('../../db');
const { getRequiredExpForLevel } = require('../../utils/leveling');
const { renderProfileCard } = require('../../utils/profileCard');
const { isValidTimeZone } = require('../../utils/timezone');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('profile')
        .setDescription('Show your custom Kuroshio level card and chat count.')
        .addUserOption((option) =>
            option
                .setName('user')
                .setDescription('Optional member whose profile card you want to view')
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('timezone')
                .setDescription('Set IANA zone (e.g. Asia/Manila), "hide", "unhide", or "clear"')
                .setRequired(false)
        ),

    async execute(interaction) {
        const tzOption = interaction.options.getString('timezone');
        const targetUser = interaction.options.getUser('user') || interaction.user;

        if (tzOption) {
            if (targetUser.id !== interaction.user.id) {
                return interaction.reply({
                    content: '⛔ You can only update your own timezone.',
                    flags: MessageFlags.Ephemeral,
                });
            }

            await db.query(
                `INSERT INTO users (user_id, username, balance, exp, level, message_count)
                 VALUES ($1, $2, 100, 0, 1, 0)
                 ON CONFLICT (user_id)
                 DO UPDATE SET username = EXCLUDED.username;`,
                [interaction.user.id, interaction.user.username]
            );

            const clean = tzOption.trim();
            const lower = clean.toLowerCase();

            if (lower === 'hide') {
                await db.query(
                    'UPDATE users SET timezone_hidden = TRUE WHERE user_id = $1;',
                    [interaction.user.id]
                );
            } else if (lower === 'unhide') {
                await db.query(
                    'UPDATE users SET timezone_hidden = FALSE WHERE user_id = $1;',
                    [interaction.user.id]
                );
            } else if (lower === 'clear') {
                await db.query(
                    'UPDATE users SET timezone = NULL, timezone_hidden = FALSE WHERE user_id = $1;',
                    [interaction.user.id]
                );
            } else if (isValidTimeZone(clean)) {
                await db.query(
                    'UPDATE users SET timezone = $1, timezone_hidden = FALSE WHERE user_id = $2;',
                    [clean, interaction.user.id]
                );
            } else {
                return interaction.reply({
                    content: '⚠️ Invalid timezone. Enter an IANA zone like `Asia/Manila` or `America/New_York`, or use `hide`, `unhide`, or `clear`.',
                    flags: MessageFlags.Ephemeral,
                });
            }
        }

        await interaction.deferReply();

        try {
            const targetMember = await interaction.guild.members
                .fetch(targetUser.id)
                .catch(() => null);

            const res = await db.query(
                `INSERT INTO users (user_id, username, balance, exp, level, message_count)
                 VALUES ($1, $2, 100, 0, 1, 0)
                 ON CONFLICT (user_id)
                 DO UPDATE SET username = EXCLUDED.username
                 RETURNING
                     exp,
                     level,
                     message_count,
                     timezone,
                     timezone_hidden,
                     bg_url,
                     bg_blur,
                     font_choice,
                     bio,
                     exp_bar_color,
                     outline_color,
                     text_color,
                     username_color;`,
                [targetUser.id, targetUser.username]
            );

            const row = res.rows[0];
            const level = row.level ?? 1;
            const exp = row.exp ?? 0;
            const messageCount = row.message_count ?? 0;
            const requiredExp = getRequiredExpForLevel(level);

            const avatarUrl = targetUser.displayAvatarURL({
                extension: 'png',
                size: 256,
            });

            const buffer = await renderProfileCard({
                username: targetMember?.displayName || targetUser.username,
                handle: targetUser.username,
                avatarUrl,
                level,
                exp,
                requiredExp,
                messageCount,
                joinedTimestamp: targetMember?.joinedTimestamp,
                timezone: row.timezone,
                timezoneHidden: row.timezone_hidden ?? false,
                bgUrl: row.bg_url,
                bgBlur: row.bg_blur ?? true,
                fontChoice: row.font_choice || 'modern',
                bio: row.bio || 'Riding the Kuroshio current.',
                expBarColor: row.exp_bar_color || '#38bdf8',
                outlineColor: row.outline_color || '#7dd3fc',
                textColor: row.text_color || '#f8fafc',
                usernameColor: row.username_color || '#ffffff',
            });

            const attachment = new AttachmentBuilder(buffer, { name: 'kuroshio-profile.png' });

            const buttons = [
                new ButtonBuilder()
                    .setCustomId(`profile_violations_${targetUser.id}`)
                    .setLabel('Violation List')
                    .setStyle(ButtonStyle.Secondary),
            ];

            if (targetUser.id === interaction.user.id) {
                buttons.push(
                    new ButtonBuilder()
                        .setCustomId(`profile_customize_${targetUser.id}`)
                        .setLabel('Customize')
                        .setStyle(ButtonStyle.Secondary)
                );
            }

            const components = [new ActionRowBuilder().addComponents(buttons)];

            await interaction.editReply({
                files: [attachment],
                components,
            });
        } catch (err) {
            console.error('Error in /profile:', err);
            await interaction.editReply({
                content: '⚠️ Could not generate that profile card right now.',
            });
        }
    },
};