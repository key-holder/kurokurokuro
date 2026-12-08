const {
    Events,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    RoleSelectMenuBuilder,
    UserSelectMenuBuilder,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const db = require('../db');

const pendingGiveawayDrafts = new Map();
let sweepInterval = null;
let nextTimerTimeout = null;

function parseDurationMs(input) {
    const raw = String(input || '').trim().toLowerCase();
    const match = raw.match(/^(\d+)\s*(s|sec|m|min|h|hr|d|day|days)$/);
    if (!match) return null;

    const amount = Number(match[1]);
    if (!Number.isFinite(amount) || amount <= 0) return null;

    const unit = match[2];
    if (unit === 's' || unit === 'sec') return amount * 1000;
    if (unit === 'm' || unit === 'min') return amount * 60 * 1000;
    if (unit === 'h' || unit === 'hr') return amount * 60 * 60 * 1000;
    if (unit === 'd' || unit === 'day' || unit === 'days') return amount * 24 * 60 * 60 * 1000;
    return null;
}

function isValidHex(hex) {
    return typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex.trim());
}

function isHttpUrl(url) {
    if (!url) return false;
    try {
        const u = new URL(url);
        return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
        return false;
    }
}

function pickRandomWinners(entries, count) {
    const pool = [...new Set(Array.isArray(entries) ? entries : [])];
    const winners = [];
    const target = Math.min(Math.max(1, Number(count) || 1), pool.length);
    while (winners.length < target && pool.length > 0) {
        const idx = Math.floor(Math.random() * pool.length);
        winners.push(pool[idx]);
        pool.splice(idx, 1);
    }
    return winners;
}

function buildGiveawayEmbed(gw, isEnded = false) {
    const entries = Array.isArray(gw.entries) ? gw.entries : [];
    const winners = Array.isArray(gw.winners) ? gw.winners : [];
    const color = isEnded ? '#64748b' : (isValidHex(gw.color) ? gw.color : '#38bdf8');
    const unixEnd = Math.floor(new Date(gw.ends_at).getTime() / 1000);

    const lines = [];
    if (gw.description) lines.push(gw.description);
    lines.push(
        '',
        `🎁 **Prize:** ${gw.prize}`,
        `🏆 **Winners:** ${gw.winner_count || 1}`,
        `🎟️ **Entries:** ${entries.length}`
    );

    if (gw.sponsor_user_id) {
        lines.push(`🤝 **Sponsored by:** <@${gw.sponsor_user_id}>`);
    }

    lines.push(
        isEnded
            ? `⏹️ **Ended:** <t:${unixEnd}:R>`
            : `⏳ **Ends:** <t:${unixEnd}:R> (<t:${unixEnd}:f>)`
    );

    if (isEnded) {
        const winnerMentions = winners.length
            ? winners.map((id) => `<@${id}>`).join(', ')
            : '*No valid entries*';
        lines.push(`🎉 **Winner(s):** ${winnerMentions}`);
    }

    const embed = new EmbedBuilder()
        .setColor(color)
        .setTitle(isEnded ? `🎉 ENDED — ${gw.title}` : `🎉 ${gw.title}`)
        .setDescription(lines.join('\n').slice(0, 4096));

    const mode = gw.image_mode === 'full' ? 'full' : 'corner';
    if (isHttpUrl(gw.image_url)) {
        if (mode === 'full') {
            embed.setImage(gw.image_url);
        } else {
            embed.setThumbnail(gw.image_url);
        }
    }

    const footerParts = [`Giveaway #${gw.id}`];
    if (gw.footer_text) footerParts.push(gw.footer_text);
    embed.setFooter({ text: footerParts.join(' • ').slice(0, 2048) });

    return embed;
}

function buildGiveawayJoinRow(giveawayId) {
    return [
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`gw_join:${giveawayId}`)
                .setLabel('Join Giveaway')
                .setStyle(ButtonStyle.Primary)
        ),
    ];
}

function buildRoleAndSponsorComponents(draftKey) {
    const sponsorUserMenu = new UserSelectMenuBuilder()
        .setCustomId(`gw_sponsor_user:${draftKey}`)
        .setPlaceholder('Sponsor user (optional)')
        .setMinValues(0)
        .setMaxValues(1);

    const pingRoleMenu = new RoleSelectMenuBuilder()
        .setCustomId(`gw_role_ping:${draftKey}`)
        .setPlaceholder('Announcement ping role (optional)')
        .setMinValues(0)
        .setMaxValues(1);

    const curatorRoleMenu = new RoleSelectMenuBuilder()
        .setCustomId(`gw_role_curator:${draftKey}`)
        .setPlaceholder('Curator role for results ping (optional)')
        .setMinValues(0)
        .setMaxValues(1);

    const modRoleMenu = new RoleSelectMenuBuilder()
        .setCustomId(`gw_role_mod:${draftKey}`)
        .setPlaceholder('Moderator role for results ping (optional)')
        .setMinValues(0)
        .setMaxValues(1);

    const launchBtn = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`gw_launch:${draftKey}`)
            .setLabel('Launch Giveaway Here')
            .setStyle(ButtonStyle.Success)
    );

    return [
        new ActionRowBuilder().addComponents(sponsorUserMenu),
        new ActionRowBuilder().addComponents(pingRoleMenu),
        new ActionRowBuilder().addComponents(curatorRoleMenu),
        new ActionRowBuilder().addComponents(modRoleMenu),
        launchBtn,
    ];
}

function formatDraftSummary(draft) {
    return [
        `🎛️ **Giveaway Setup — \`${draft.title}\`**`,
        `• **Prize:** ${draft.prize} | **Winners:** ${draft.winnerCount} | **Duration:** \`${draft.durationLabel}\``,
        `• **Footnote:** ${draft.footerText ? `\`${draft.footerText}\`` : '*None*'} | **Color:** \`${draft.color}\` | **Image:** \`${draft.imageUrl ? draft.imageMode : 'None'}\``,
        `• **Sponsor:** ${draft.sponsorUserId ? `<@${draft.sponsorUserId}>` : '*None*'}`,
        `• **Announce Ping Role:** ${draft.pingRoleId ? `<@&${draft.pingRoleId}>` : '*None*'}`,
        `• **Curator Role (Results):** ${draft.curatorRoleId ? `<@&${draft.curatorRoleId}>` : '*None*'}`,
        `• **Moderator Role (Results):** ${draft.moderatorRoleId ? `<@&${draft.moderatorRoleId}>` : '*None*'}`,
    ].join('\n');
}

async function launchDraftGiveaway(interaction, draft) {
    const endsAt = new Date(Date.now() + draft.durationMs);

    const inserted = await db.query(
        `INSERT INTO giveaways (
            guild_id, channel_id, title, prize, sponsor_user_id, description, footer_text,
            color, image_url, image_mode, ping_role_id, curator_role_id,
            moderator_role_id, winner_count, ends_at, status, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'active', $16)
         RETURNING *;`,
        [
            interaction.guildId,
            interaction.channel.id,
            draft.title,
            draft.prize,
            draft.sponsorUserId || null,
            draft.description,
            draft.footerText,
            draft.color,
            draft.imageUrl,
            draft.imageMode,
            draft.pingRoleId || null,
            draft.curatorRoleId || null,
            draft.moderatorRoleId || null,
            draft.winnerCount,
            endsAt.toISOString(),
            interaction.user.id,
        ]
    );

    const gw = inserted.rows[0];
    const pingContent = draft.pingRoleId ? `<@&${draft.pingRoleId}>` : null;

    const msg = await interaction.channel.send({
        content: pingContent,
        embeds: [buildGiveawayEmbed(gw, false)],
        components: buildGiveawayJoinRow(gw.id),
        allowedMentions: draft.pingRoleId ? { roles: [draft.pingRoleId] } : { parse: [] },
    });

    await db.query('UPDATE giveaways SET message_id = $1 WHERE id = $2;', [msg.id, gw.id]);
    scheduleNextGiveawayTimer(interaction.client);

    return gw;
}

async function finalizeGiveawayById(client, giveawayId) {
    const res = await db.query('SELECT * FROM giveaways WHERE id = $1;', [giveawayId]);
    const gw = res.rows[0];
    if (!gw || gw.status === 'ended') return null;

    const winners = pickRandomWinners(gw.entries, gw.winner_count);

    const updated = await db.query(
        `UPDATE giveaways
         SET status = 'ended', winners = $1::jsonb
         WHERE id = $2
         RETURNING *;`,
        [JSON.stringify(winners), giveawayId]
    );
    const endedGw = updated.rows[0];

    const guild = await client.guilds.fetch(endedGw.guild_id).catch(() => null);
    const channel = guild
        ? await guild.channels.fetch(endedGw.channel_id).catch(() => null)
        : null;

    if (channel?.isTextBased()) {
        if (endedGw.message_id) {
            const msg = await channel.messages.fetch(endedGw.message_id).catch(() => null);
            if (msg) {
                await msg.edit({
                    embeds: [buildGiveawayEmbed(endedGw, true)],
                    components: [],
                }).catch(() => {});
            }
        }

        const pingRoles = [endedGw.curator_role_id, endedGw.moderator_role_id].filter(Boolean);
        const winnerMentions = winners.map((id) => `<@${id}>`);
        const staffMentions = pingRoles.map((rid) => `<@&${rid}>`);

        const resultLines = [
            ...staffMentions,
            winners.length
                ? `🎉 **Giveaway #${endedGw.id} (\`${endedGw.prize}\`) Ended!** Winner(s): ${winnerMentions.join(', ')}`
                : `⏹️ **Giveaway #${endedGw.id} (\`${endedGw.prize}\`) Ended** with no entries.`,
        ].filter(Boolean);

        await channel.send({
            content: resultLines.join('\n'),
            allowedMentions: {
                users: winners,
                roles: pingRoles,
            },
        }).catch(() => {});
    }

    return endedGw;
}

async function rerollGiveawayById(client, giveawayId, guildId) {
    const res = await db.query(
        'SELECT * FROM giveaways WHERE id = $1 AND guild_id = $2;',
        [giveawayId, guildId]
    );
    const gw = res.rows[0];
    if (!gw) return { message: `⚠️ Giveaway \`#${giveawayId}\` not found.` };
    if (gw.status !== 'ended') return { message: `⚠️ Giveaway \`#${giveawayId}\` is still active.` };

    const winners = pickRandomWinners(gw.entries, gw.winner_count);
    if (!winners.length) {
        return { message: `ℹ️ Giveaway \`#${giveawayId}\` has no entries to reroll.` };
    }

    await db.query(
        'UPDATE giveaways SET winners = $1::jsonb WHERE id = $2;',
        [JSON.stringify(winners), giveawayId]
    );

    const guild = await client.guilds.fetch(guildId).catch(() => null);
    const channel = guild ? await guild.channels.fetch(gw.channel_id).catch(() => null) : null;
    if (channel?.isTextBased()) {
        const pingRoles = [gw.curator_role_id, gw.moderator_role_id].filter(Boolean);
        const winnerMentions = winners.map((id) => `<@${id}>`).join(', ');
        const staffMentions = pingRoles.map((rid) => `<@&${rid}>`).join(' ');

        await channel.send({
            content: `${staffMentions ? `${staffMentions}\n` : ''}🔁 **Reroll for Giveaway #${gw.id} (\`${gw.prize}\`):** ${winnerMentions}!`,
            allowedMentions: {
                users: winners,
                roles: pingRoles,
            },
        }).catch(() => {});
    }

    return { message: `✅ Rerolled giveaway \`#${giveawayId}\`: ${winners.map((id) => `<@${id}>`).join(', ')}.` };
}

async function sweepDueGiveaways(client) {
    try {
        const due = await db.query(
            `SELECT id FROM giveaways
             WHERE status = 'active' AND ends_at <= NOW()
             ORDER BY ends_at ASC
             LIMIT 20;`
        );
        for (const row of due.rows) {
            await finalizeGiveawayById(client, row.id);
        }
    } catch (err) {
        console.error('[giveawayManager] Sweep error:', err);
    }
}

async function scheduleNextGiveawayTimer(client) {
    if (nextTimerTimeout) {
        clearTimeout(nextTimerTimeout);
        nextTimerTimeout = null;
    }

    try {
        const nextRes = await db.query(
            `SELECT id, ends_at FROM giveaways
             WHERE status = 'active'
             ORDER BY ends_at ASC
             LIMIT 1;`
        );
        const nextRow = nextRes.rows[0];
        if (!nextRow) return;

        const delayMs = Math.max(0, new Date(nextRow.ends_at).getTime() - Date.now());
        const cappedDelay = Math.min(delayMs, 24 * 60 * 60 * 1000);

        nextTimerTimeout = setTimeout(async () => {
            await sweepDueGiveaways(client);
            scheduleNextGiveawayTimer(client);
        }, cappedDelay);
    } catch (err) {
        console.error('[giveawayManager] Schedule timer error:', err);
    }
}

module.exports = {
    name: Events.InteractionCreate,
    pendingGiveawayDrafts,
    finalizeGiveawayById,
    rerollGiveawayById,

    async execute(interaction) {
        try {
            if (interaction.isModalSubmit() && interaction.customId === 'gw_create_modal') {
                const titlePrizeRaw = interaction.fields.getTextInputValue('gw_title_prize').trim();
                const metaRaw = interaction.fields.getTextInputValue('gw_duration_winners').trim();
                const imgRaw = interaction.fields.getTextInputValue('gw_image').trim();
                const description = interaction.fields.getTextInputValue('gw_desc').trim() || null;
                const footerText = interaction.fields.getTextInputValue('gw_footer').trim() || null;

                const [rawTitlePart, rawPrizePart] = titlePrizeRaw.split('|').map((s) => (s || '').trim());
                const prize = (rawPrizePart || rawTitlePart).slice(0, 200);
                const title = (rawTitlePart || prize).slice(0, 200);

                if (!prize) {
                    return interaction.reply({
                        content: '⚠️ Please enter at least a title or prize.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const [durPart, winPart, hexPart] = metaRaw.split('|').map((s) => (s || '').trim());
                const durationMs = parseDurationMs(durPart);
                if (!durationMs) {
                    return interaction.reply({
                        content: '⚠️ Invalid duration. Use a format like `30s`, `15m`, `2h`, or `3d`.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const parsedWinners = Number(winPart);
                const winnerCount = Number.isInteger(parsedWinners) && parsedWinners > 0
                    ? Math.min(parsedWinners, 25)
                    : 1;

                const color = isValidHex(hexPart) ? hexPart.toLowerCase() : '#38bdf8';

                let imageUrl = null;
                let imageMode = 'corner';
                if (imgRaw) {
                    const [urlPart, modePart] = imgRaw.split('|').map((s) => (s || '').trim());
                    if (isHttpUrl(urlPart)) {
                        imageUrl = urlPart;
                    }
                    if (modePart && modePart.toLowerCase() === 'full') {
                        imageMode = 'full';
                    }
                }

                const draftKey = `${interaction.user.id}:${Date.now()}`;
                const draft = {
                    title,
                    prize,
                    sponsorUserId: null,
                    durationMs,
                    durationLabel: durPart,
                    winnerCount,
                    color,
                    imageUrl,
                    imageMode,
                    description,
                    footerText,
                    pingRoleId: null,
                    curatorRoleId: null,
                    moderatorRoleId: null,
                };
                pendingGiveawayDrafts.set(draftKey, draft);

                return interaction.reply({
                    content: formatDraftSummary(draft),
                    components: buildRoleAndSponsorComponents(draftKey),
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (interaction.isUserSelectMenu() && interaction.customId.startsWith('gw_sponsor_user:')) {
                const draftKey = interaction.customId.slice('gw_sponsor_user:'.length);
                const draft = pendingGiveawayDrafts.get(draftKey);
                if (!draft) return interaction.reply({ content: '⚠️ Giveaway draft expired.', flags: MessageFlags.Ephemeral });
                draft.sponsorUserId = interaction.values[0] || null;
                return interaction.update({ content: formatDraftSummary(draft) });
            }

            if (interaction.isRoleSelectMenu()) {
                if (interaction.customId.startsWith('gw_role_ping:')) {
                    const draftKey = interaction.customId.slice('gw_role_ping:'.length);
                    const draft = pendingGiveawayDrafts.get(draftKey);
                    if (!draft) return interaction.reply({ content: '⚠️ Giveaway draft expired.', flags: MessageFlags.Ephemeral });
                    draft.pingRoleId = interaction.values[0] || null;
                    return interaction.update({ content: formatDraftSummary(draft) });
                }

                if (interaction.customId.startsWith('gw_role_curator:')) {
                    const draftKey = interaction.customId.slice('gw_role_curator:'.length);
                    const draft = pendingGiveawayDrafts.get(draftKey);
                    if (!draft) return interaction.reply({ content: '⚠️ Giveaway draft expired.', flags: MessageFlags.Ephemeral });
                    draft.curatorRoleId = interaction.values[0] || null;
                    return interaction.update({ content: formatDraftSummary(draft) });
                }

                if (interaction.customId.startsWith('gw_role_mod:')) {
                    const draftKey = interaction.customId.slice('gw_role_mod:'.length);
                    const draft = pendingGiveawayDrafts.get(draftKey);
                    if (!draft) return interaction.reply({ content: '⚠️ Giveaway draft expired.', flags: MessageFlags.Ephemeral });
                    draft.moderatorRoleId = interaction.values[0] || null;
                    return interaction.update({ content: formatDraftSummary(draft) });
                }
            }

            if (interaction.isButton()) {
                if (interaction.customId.startsWith('gw_launch:')) {
                    const draftKey = interaction.customId.slice('gw_launch:'.length);
                    const draft = pendingGiveawayDrafts.get(draftKey);
                    if (!draft) {
                        return interaction.reply({ content: '⚠️ Giveaway draft expired. Run `/giveaway create` again.', flags: MessageFlags.Ephemeral });
                    }
                    pendingGiveawayDrafts.delete(draftKey);

                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                    const gw = await launchDraftGiveaway(interaction, draft);
                    return interaction.editReply(`🎉 Launched Giveaway \`#${gw.id}\` (**${gw.prize}**) in ${interaction.channel}!`);
                }

                if (interaction.customId.startsWith('gw_join:')) {
                    const giveawayId = Number(interaction.customId.slice('gw_join:'.length));
                    const res = await db.query('SELECT * FROM giveaways WHERE id = $1;', [giveawayId]);
                    const gw = res.rows[0];

                    if (!gw || gw.status !== 'active') {
                        return interaction.reply({
                            content: '⏹️ This giveaway has already ended.',
                            flags: MessageFlags.Ephemeral,
                        });
                    }

                    if (new Date(gw.ends_at).getTime() <= Date.now()) {
                        await finalizeGiveawayById(interaction.client, giveawayId);
                        return interaction.reply({
                            content: '⏹️ This giveaway just ended!',
                            flags: MessageFlags.Ephemeral,
                        });
                    }

                    const entries = Array.isArray(gw.entries) ? [...gw.entries] : [];
                    const userId = interaction.user.id;
                    const alreadyJoined = entries.includes(userId);

                    let nextEntries;
                    let replyMsg;
                    if (alreadyJoined) {
                        nextEntries = entries.filter((id) => id !== userId);
                        replyMsg = `➖ You left **${gw.prize}**.`;
                    } else {
                        nextEntries = [...entries, userId];
                        replyMsg = `🎟️ You entered **${gw.prize}**! Good luck!`;
                    }

                    const updatedRes = await db.query(
                        'UPDATE giveaways SET entries = $1::jsonb WHERE id = $2 RETURNING *;',
                        [JSON.stringify(nextEntries), giveawayId]
                    );
                    const updatedGw = updatedRes.rows[0];

                    await interaction.message.edit({
                        embeds: [buildGiveawayEmbed(updatedGw, false)],
                        components: buildGiveawayJoinRow(updatedGw.id),
                    }).catch(() => {});

                    return interaction.reply({
                        content: replyMsg,
                        flags: MessageFlags.Ephemeral,
                    });
                }
            }
        } catch (err) {
            console.error('[giveawayManager] Interaction error:', err);
            if (interaction.deferred || interaction.replied) {
                await interaction.editReply({ content: '⚠️ Something went wrong handling that giveaway action.' }).catch(() => {});
            } else if (interaction.isRepliable()) {
                await interaction.reply({ content: '⚠️ Something went wrong handling that giveaway action.', flags: MessageFlags.Ephemeral }).catch(() => {});
            }
        }
    },

    onReady(client) {
        sweepDueGiveaways(client);
        scheduleNextGiveawayTimer(client);
        if (sweepInterval) clearInterval(sweepInterval);
        sweepInterval = setInterval(() => {
            sweepDueGiveaways(client);
        }, 15_000);
    },
};