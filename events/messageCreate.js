const { Events } = require('discord.js');
const db = require('../db');
const { getRequiredExpForLevel, syncMilestoneRoles } = require('../utils/leveling');

// Add specific channel IDs here (leave empty Set() to allow any non-blocked channel)
const ALLOWED_CHANNEL_IDS = new Set([
    '1515700801438486619',
]);

// Add specific category IDs here (checks message.channel.parentId, including threads via parent?.parentId)
const ALLOWED_CATEGORY_IDS = new Set([
    '1515695147835199579',
]);

const expCooldowns = new Map();
const COOLDOWN_MS = 15_000;

function isExpAllowedChannel(channel) {
    if (!channel) return false;

    const channelId = channel.id;
    const categoryId = channel.isThread?.()
        ? channel.parent?.parentId || channel.parentId
        : channel.parentId;

    const hasChannelFilter = ALLOWED_CHANNEL_IDS.size > 0;
    const hasCategoryFilter = ALLOWED_CATEGORY_IDS.size > 0;

    if (!hasChannelFilter && !hasCategoryFilter) return true;

    const matchesChannel = hasChannelFilter && ALLOWED_CHANNEL_IDS.has(channelId);
    const matchesCategory = hasCategoryFilter && categoryId && ALLOWED_CATEGORY_IDS.has(categoryId);

    // If both sets have IDs, allow if in an allowed channel OR under an allowed category
    return matchesChannel || matchesCategory;
}

function getRandomExpGain() {
    return Math.floor(Math.random() * 11) + 10; // 10 to 20 EXP
}

module.exports = {
    name: Events.MessageCreate,
    async execute(message) {
        if (!message.guild || message.author.bot) return;
        if (!isExpAllowedChannel(message.channel)) return;

        try {
            const res = await db.query(
                `INSERT INTO users (user_id, username, balance, exp, level, message_count)
                 VALUES ($1, $2, 100, 0, 0, 1)
                 ON CONFLICT (user_id)
                 DO UPDATE SET
                     username = EXCLUDED.username,
                     message_count = users.message_count + 1
                 RETURNING exp, level;`,
                [message.author.id, message.author.username]
            );

            let exp = Number(res.rows[0]?.exp ?? 0);
            let level = Number(res.rows[0]?.level ?? 0);

            const now = Date.now();
            const lastGain = expCooldowns.get(message.author.id) || 0;
            if (now - lastGain < COOLDOWN_MS) {
                return;
            }
            expCooldowns.set(message.author.id, now);

            exp += getRandomExpGain();
            let leveledUp = false;

            while (exp >= getRequiredExpForLevel(level)) {
                exp -= getRequiredExpForLevel(level);
                level += 1;
                leveledUp = true;
            }

            await db.query(
                `UPDATE users
                 SET exp = $1, level = $2
                 WHERE user_id = $3;`,
                [exp, level, message.author.id]
            );

            if (leveledUp) {
                const member =
                    message.member ||
                    (await message.guild.members.fetch(message.author.id).catch(() => null));
                if (member) {
                    await syncMilestoneRoles(member, level);
                }

                await message.channel
                    .send(`🌊 **${member?.displayName || message.author.username}** reached **Level ${level}**!`)
                    .catch(() => {});
            }
        } catch (err) {
            console.error('Error in messageCreate leveling:', err);
        }
    },
};