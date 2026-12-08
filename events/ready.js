const { Events } = require('discord.js');
const db = require('../db');

module.exports = {
    name: Events.ClientReady,
    once: true,
    async execute(readyClient) {
        console.log(`🤖 Logged in as ${readyClient.user.tag}`);

        try {
            if (typeof db.initDB === 'function') {
                await db.initDB();
                console.log('✅ Database initialized.');
            }
        } catch (err) {
            console.error('❌ Failed to initialize database in ready.js:', err);
        }
    },
};
