const { Events } = require('discord.js');
const db = require('../db');
const { restoreUserServerAccess } = require('../commands/staff/user');

let started = false;

module.exports = {
    name: Events.ClientReady,
    once: true,
    execute(client) {
        if (started) return;
        started = true;

        setInterval(async () => {
            try {
                const expired = await db.query(
                    `SELECT guild_id, user_id, thread_id
                     FROM seized_timeouts
                     WHERE expires_at <= NOW();`
                );

                for (const row of expired.rows) {
                    const guild =
                        client.guilds.cache.get(row.guild_id) ||
                        (await client.guilds.fetch(row.guild_id).catch(() => null));
                    if (!guild) continue;

                    await restoreUserServerAccess(guild, row.user_id, row.thread_id);
                }
            } catch (err) {
                console.error('[Seized Watcher] Error expiring timeouts:', err);
            }
        }, 30_000);
    },
};