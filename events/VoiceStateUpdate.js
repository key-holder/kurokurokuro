const { Events, ChannelType, PermissionFlagsBits } = require('discord.js');
const db = require('../db');
const { buildVcControlPanel } = require('../utils/vcPanel');

const creatingForUser = new Set();

module.exports = {
    name: Events.VoiceStateUpdate,
    async execute(oldState, newState) {
        const guild = newState.guild || oldState.guild;
        if (!guild) return;

        const member =
            newState.member ||
            oldState.member ||
            (await guild.members.fetch(newState.id || oldState.id).catch(() => null));
        if (!member || member.user.bot) return;

        // 1. User joined or switched into the JTC lobby
        if (newState.channelId && newState.channelId !== oldState.channelId) {
            if (creatingForUser.has(member.id)) return;

            try {
                console.log('[JTC] Join detected:', member.user.tag, '->', newState.channelId);

                const res = await db.query(
                    'SELECT * FROM jtc_settings WHERE guild_id = $1;',
                    [guild.id]
                );

                const lobbyRow = res.rows.find(
                    (r) =>
                        r.lobby_channel_id === newState.channelId ||
                        r.channel_id === newState.channelId ||
                        r.jtc_channel_id === newState.channelId
                );

                if (!lobbyRow) {
                    console.log('[JTC] No matching lobby row in jtc_settings for channel:', newState.channelId);
                    return;
                }

                creatingForUser.add(member.id);

                const lobbyId =
                    lobbyRow.lobby_channel_id || lobbyRow.channel_id || lobbyRow.jtc_channel_id;
                const parentCategoryId =
                    lobbyRow.category_id || newState.channel?.parentId || null;

                const tempChannel = await guild.channels.create({
                    name: `🌊 ${member.displayName}'s Room`.slice(0, 100),
                    type: ChannelType.GuildVoice,
                    parent: parentCategoryId,
                    permissionOverwrites: [
                        {
                            id: member.id,
                            allow: [
                                PermissionFlagsBits.ViewChannel,
                                PermissionFlagsBits.Connect,
                                PermissionFlagsBits.Speak,
                                PermissionFlagsBits.SendMessages,
                                PermissionFlagsBits.ManageChannels,
                                PermissionFlagsBits.MoveMembers,
                            ],
                        },
                    ],
                });

                console.log('[JTC] Spawned temp VC:', tempChannel.id);

                await db.query(
                    `INSERT INTO temp_voice_channels (channel_id, guild_id, owner_id)
                     VALUES ($1, $2, $3)
                     ON CONFLICT (channel_id)
                     DO UPDATE SET owner_id = EXCLUDED.owner_id;`,
                    [tempChannel.id, guild.id, member.id]
                );

                await db.query(
                    `INSERT INTO vc_managers (channel_id, user_id, granted_by)
                     VALUES ($1, $2, $3)
                     ON CONFLICT DO NOTHING;`,
                    [tempChannel.id, member.id, member.id]
                );

                if (member.voice.channelId === lobbyId) {
                    await member.voice.setChannel(tempChannel);
                }

                await tempChannel
                    .send(buildVcControlPanel(member.id))
                    .catch((err) => console.error('[JTC] Failed sending VC control panel:', err));
            } catch (err) {
                console.error('[JTC] Error creating temp VC:', err);
            } finally {
                creatingForUser.delete(member.id);
            }
        }

        // 2. Cleanup empty temp VC when a member leaves
        if (oldState.channelId && oldState.channelId !== newState.channelId) {
            try {
                const tempRes = await db.query(
                    `SELECT channel_id, owner_id
                     FROM temp_voice_channels
                     WHERE guild_id = $1 AND channel_id = $2
                     LIMIT 1;`,
                    [guild.id, oldState.channelId]
                );

                const tempRow = tempRes.rows[0];
                if (!tempRow) return;

                const leftChannel =
                    oldState.channel ||
                    (await guild.channels.fetch(oldState.channelId).catch(() => null));
                if (!leftChannel) return;

                const humansLeft = [...leftChannel.members.values()].filter((m) => !m.user.bot);
                if (humansLeft.length === 0) {
                    await leftChannel.delete('Temporary VC is empty').catch(() => {});
                    await db.query('DELETE FROM vc_managers WHERE channel_id = $1;', [oldState.channelId]);
                    await db.query('DELETE FROM temp_voice_channels WHERE channel_id = $1;', [oldState.channelId]);
                } else if (tempRow.owner_id === member.id) {
                    const nextOwner = humansLeft[0];
                    await db.query(
                        'UPDATE temp_voice_channels SET owner_id = $1 WHERE channel_id = $2;',
                        [nextOwner.id, oldState.channelId]
                    );
                    await db.query(
                        `INSERT INTO vc_managers (channel_id, user_id, granted_by)
                         VALUES ($1, $2, $3)
                         ON CONFLICT DO NOTHING;`,
                        [oldState.channelId, nextOwner.id, nextOwner.id]
                    );
                }
            } catch (err) {
                console.error('[JTC] Error cleaning up temp VC:', err);
            }
        }
    },
};