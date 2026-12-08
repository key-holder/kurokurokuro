require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { Client, Collection, GatewayIntentBits, Events } = require('discord.js');
const { registerCustomFonts } = require('./utils/fonts');

// Catch silent promise rejections or uncaught errors so they print clearly in Render logs
process.on('unhandledRejection', (err) => {
    console.error('🚨 Unhandled Promise Rejection:', err);
});

process.on('uncaughtException', (err) => {
    console.error('🚨 Uncaught Exception:', err);
});

// 1. Register custom Canvas fonts before rendering any profile cards
registerCustomFonts();

// 2. Express Keep-Alive Server for Render
const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (req, res) => {
    res.send('🌊 Kuroshio is awake and riding the current!');
});

app.listen(PORT, () => {
    console.log(`🌐 Web server listening on port ${PORT}`);
});

// 3. Discord Client Setup
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildMembers,
    ],
});

// 4. Load Slash Commands recursively from /commands
client.commands = new Collection();

function getJsFiles(dirPath) {
    if (!fs.existsSync(dirPath)) return [];
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    const files = [];

    for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
            files.push(...getJsFiles(fullPath));
        } else if (entry.isFile() && entry.name.endsWith('.js')) {
            files.push(fullPath);
        }
    }
    return files;
}

const commandFiles = getJsFiles(path.join(__dirname, 'commands'));
for (const filePath of commandFiles) {
    const command = require(filePath);
    if ('data' in command && 'execute' in command) {
        client.commands.set(command.data.name, command);
    } else {
        console.warn(`⚠️ Skipping ${filePath}: missing "data" or "execute".`);
    }
}
console.log(`📦 Loaded ${client.commands.size} slash commands.`);

// 5. Load Event Handlers recursively from /events
const eventFiles = getJsFiles(path.join(__dirname, 'events'));
let loadedEvents = 0;
for (const filePath of eventFiles) {
    const event = require(filePath);
    if (event && event.name && typeof event.execute === 'function') {
        if (event.once) {
            client.once(event.name, (...args) => event.execute(...args));
        } else {
            client.on(event.name, (...args) => event.execute(...args));
        }
        loadedEvents++;
    } else {
        console.warn(`⚠️ Skipping event file ${filePath}: missing "name" or "execute".`);
    }
}
console.log(`🎧 Loaded ${loadedEvents} event handlers.`);

// Backup ready log in case no event file logs login
client.once(Events.ClientReady, (readyClient) => {
    console.log(`🌊 Discord bot online as ${readyClient.user.tag}`);
});

// 6. Login with explicit step and error logging
if (!process.env.DISCORD_TOKEN) {
    console.error('❌ Missing DISCORD_TOKEN environment variable! Add it in Render -> Environment.');
} else {
    console.log('🔐 Calling client.login(DISCORD_TOKEN)...');
    client.login(process.env.DISCORD_TOKEN)
        .then(() => {
            console.log('✅ client.login() promise resolved.');
        })
        .catch((err) => {
            console.error('❌ Discord client.login() failed:', err);
        });
}
