const { Events, PermissionFlagsBits } = require('discord.js');
const db = require('../db');

// Tune thresholds to your server
const SPAM_WINDOW_MS = 6000;      // Look back 6 seconds
const SPAM_MAX_MESSAGES = 5;      // 5+ messages in SPAM_WINDOW_MS triggers burst spam
const DUPLICATE_THRESHOLD = 3;    // 3 identical messages in SPAM_WINDOW_MS triggers duplicate spam
const SPAM_TIMEOUT_MINUTES = 10;  // Set to 0 to disable auto-timeout on spam

const recentMessages = new Map(); // key: `${guildId}:${userId}` -> number[] or { ts, content }[]

function normalizeText(str = '') {
    return str.trim().toLowerCase().replace(/\s+/g, ' ');
}

module.exports = {
    name: Events.MessageCreate,
    async execute(message) {
        if (!message.guild || message.author?.bot) return;

        // Skip administrators and users with Manage Messages
        if (
            message.member?.permissions?.has(PermissionFlagsBits.Administrator) ||
            message.member?.permissions?.has(PermissionFlagsBits.ManageMessages)
        ) {
            return;
        }

        const now = Date.now();
        const key = `${message.guild.id}:${message.author.id}`;
        const normalized = normalizeText(message.content);

        const history = recentMessages.get(key) || [];
        const active = history.filter((item) => now - item.ts <= SPAM_WINDOW_MS);
        active.push({ ts: now, content: normalized, msg: message });
        recentMessages.set(key, active);

        const isBurstSpam = active.length >= SPAM_MAX_MESSAGES;
        const duplicateCount = normalized
            ? active.filter((item) => item.content === normalized).length
            : 0;
        const isDuplicateSpam = duplicateCount >= DUPLICATE_THRESHOLD;

        if (!isBurstSpam && !isDuplicateSpam) return;

        const reason = isBurstSpam
            ? `Rapid message spam (${active.length} messages in ${SPAM_WINDOW_MS / 1000}s)`
            : `Repeated message spam (${duplicateCount}x identical messages)`;

        // Delete the messages from the current spam burst
        for (const entry of active) {
            if (entry.msg?.deletable) {
                await entry.msg.delete().catch(() => {});
            }
        }
        recentMessages.delete(key);

        // Log warning in Neon user_warnings
        await db
            .query(
                `INSERT INTO user_warnings (guild_id, user_id, moderator_id, reason)
                 VALUES ($1, $2, $3, $4);`,
                [message.guild.id, message.author.id, message.client.user.id, reason]
            )
            .catch(() => {});

        // Optional timeout if bot has ModerateMembers and role hierarchy allows
        if (
            SPAM_TIMEOUT_MINUTES > 0 &&
            message.member?.moderatable &&
            message.guild.members.me?.permissions?.has(PermissionFlagsBits.ModerateMembers)
        ) {
            await message.member
                .timeout(SPAM_TIMEOUT_MINUTES * 60_000, reason)
                .catch(() => {});
        }

        await message.channel
            .send({
                content: `⚠️ ${message.author}, slow down — spam is not allowed here.`,
            })
            .then((m) => setTimeout(() => m.delete().catch(() => {}), 5000))
            .catch(() => {});
    },
};