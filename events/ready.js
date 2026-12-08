const { Events } = require('discord.js');
const db = require('../db');

module.exports = {
    name: Events.ClientReady,
    once: true,
    async execute(readyClient) {
        console.log(`🤖 Logged in as ${readyClient.user.tag}`);
        await db.initDB();
    },
};