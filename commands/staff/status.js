const os = require('node:os');
const { SlashCommandBuilder, EmbedBuilder, version: djsVersion } = require('discord.js');
const db = require('../../db');
const { hasStaffRole } = require('../../utils/staffCheck');

function formatDuration(totalSeconds) {
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = Math.floor(totalSeconds % 60);

    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    parts.push(`${seconds}s`);
    return parts.join(' ');
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('status')
        .setDescription('[MOD]: shows Kuroshio latency, database speed, memory, and runtime stats.'),

    async execute(interaction) {
        if (!hasStaffRole(interaction)) {
            return interaction.reply({
                content: '⛔ Access denied. Only members with **@Admin** or **@Curator** can run `/ping`.',
                ephemeral: true,
            });
        }

        const sent = await interaction.reply({
            content: '🌊 Running diagnostics...',
            fetchReply: true,
        });

        // 1. Latency metrics
        const wsPing = Math.round(interaction.client.ws.ping);
        const roundtripMs = sent.createdTimestamp - interaction.createdTimestamp;

        // 2. Neon PostgreSQL latency check
        let dbStatus = '🟢 Online';
        let dbLatencyMs = null;
        const dbStart = performance.now();
        try {
            await db.query('SELECT 1');
            dbLatencyMs = (performance.now() - dbStart).toFixed(1);
        } catch (err) {
            console.error('DB ping failed:', err);
            dbStatus = '🔴 Unreachable';
        }

        // 3. Process & system metrics
        const mem = process.memoryUsage();
        const rssMb = (mem.rss / 1024 / 1024).toFixed(1);
        const heapUsedMb = (mem.heapUsed / 1024 / 1024).toFixed(1);
        const heapTotalMb = (mem.heapTotal / 1024 / 1024).toFixed(1);
        const procUptime = formatDuration(process.uptime());
        const clientUptime = interaction.client.uptime
            ? formatDuration(interaction.client.uptime / 1000)
            : 'N/A';
        const loadAvg = os.loadavg().map((n) => n.toFixed(2)).join(' / ');

        const embed = new EmbedBuilder()
            .setTitle('🌊 Kuroshio — System & Bot Diagnostics')
            .setColor(dbStatus.startsWith('🟢') ? 0x1d9bf0 : 0xed4245)
            .addFields(
                {
                    name: '⚡ Latency',
                    value: [
                        `**WS Heartbeat:** ${wsPing >= 0 ? `${wsPing}ms` : 'N/A'}`,
                        `**Round-Trip:** ${roundtripMs}ms`,
                        `**Neon DB Query:** ${dbLatencyMs !== null ? `${dbLatencyMs}ms` : 'Error'}`,
                    ].join('\n'),
                    inline: true,
                },
                {
                    name: '🗄️ Database & Scope',
                    value: [
                        `**Neon Status:** ${dbStatus}`,
                        `**Guilds Cached:** ${interaction.client.guilds.cache.size}`,
                        `**Users Cached:** ${interaction.client.users.cache.size}`,
                    ].join('\n'),
                    inline: true,
                },
                {
                    name: '⏱️ Uptime',
                    value: [
                        `**Process:** ${procUptime}`,
                        `**Client:** ${clientUptime}`,
                        `**PID:** \`${process.pid}\``,
                    ].join('\n'),
                    inline: true,
                },
                {
                    name: '🧠 Memory & Host',
                    value: [
                        `**RSS:** ${rssMb} MB`,
                        `**Heap:** ${heapUsedMb} / ${heapTotalMb} MB`,
                        `**Load (1m/5m/15m):** ${loadAvg}`,
                        `**Cores / Arch:** ${os.cpus().length} vCPU (${os.platform()} ${os.arch()})`,
                    ].join('\n'),
                    inline: false,
                }
            )
            .setFooter({
                text: `Node ${process.version} • discord.js v${djsVersion}`,
            })
            .setTimestamp();

        await interaction.editReply({ content: null, embeds: [embed] });
    },
};