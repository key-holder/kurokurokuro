const { Events } = require('discord.js');
const db = require('../db');

module.exports = {
    name: Events.AutoModerationActionExecution,
    async execute(actionExecution) {
        const guild = actionExecution.guild;
        const userId = actionExecution.userId;
        if (!guild || !userId) return;

        // Ignore bots if needed
        const member =
            guild.members.cache.get(userId) ||
            (await guild.members.fetch(userId).catch(() => null));
        if (member?.user?.bot) return;

        const ruleName = actionExecution.rule?.name || `Rule #${actionExecution.ruleId}`;
        const triggerType = actionExecution.ruleTriggerType;
        const snippet = actionExecution.content
            ? ` — "${actionExecution.content.slice(0, 120)}"`
            : '';

        const reason = `[AutoMod: ${ruleName} (trigger ${triggerType})]${snippet}`.slice(0, 450);

        try {
            await db.query(
                `INSERT INTO user_warnings (guild_id, user_id, moderator_id, reason)
                 VALUES ($1, $2, $3, $4);`,
                [guild.id, userId, guild.client.user.id, reason]
            );

            const channel = actionExecution.channel;
            if (channel && channel.isTextBased()) {
                await channel
                    .send(`⚠️ <@${userId}> received an automatic warning from **${ruleName}**.`)
                    .then((msg) => setTimeout(() => msg.delete().catch(() => {}), 8_000))
                    .catch(() => {});
            }
        } catch (err) {
            console.error('[AutoModWarn] Failed to log AutoMod warning:', err);
        }
    },
};