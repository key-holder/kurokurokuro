const {
    Events,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    RoleSelectMenuBuilder,
    EmbedBuilder,
    MessageFlags,
} = require('discord.js');
const db = require('../db');

const pendingCategoryDrafts = new Map();
const selectedAccessPanelByUser = new Map();

const BUTTON_COLOR_MAP = {
    blurple: ButtonStyle.Primary,
    primary: ButtonStyle.Primary,
    blue: ButtonStyle.Primary,
    grey: ButtonStyle.Secondary,
    gray: ButtonStyle.Secondary,
    secondary: ButtonStyle.Secondary,
    green: ButtonStyle.Success,
    success: ButtonStyle.Success,
    red: ButtonStyle.Danger,
    danger: ButtonStyle.Danger,
};

function resolveButtonStyle(colorName, fallback = ButtonStyle.Primary) {
    if (!colorName) return fallback;
    const key = String(colorName).trim().toLowerCase();
    return BUTTON_COLOR_MAP[key] || fallback;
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

function buildEmbedsFromRow(row) {
    const embeds = [];
    const color = isValidHex(row.color) ? row.color : '#dc2626';
    const rawPos = (row.side_position || 'right').toLowerCase();
    const pos = ['right', 'up', 'down'].includes(rawPos) ? rawPos : 'right';

    if (pos === 'up' && isHttpUrl(row.side_image_url)) {
        embeds.push(new EmbedBuilder().setColor(color).setImage(row.side_image_url));
    }

    const infoButtons = Array.isArray(row.info_buttons) ? row.info_buttons.slice(0, 5) : [];
    const hasInlineButtons = row.info_placement === 'inline' && infoButtons.length > 0;
    const inlineButtonLabels = infoButtons.map((b) => `[ ${b.label || 'Info'} ]`).join('  ');

    const bodyLines = [row.description.slice(0, 3800)];
    if (hasInlineButtons) {
        bodyLines.push('', '────────────────────', inlineButtonLabels);
    }

    const bodyEmbed = new EmbedBuilder()
        .setColor(color)
        .setTitle(row.title)
        .setDescription(bodyLines.join('\n').slice(0, 4096));

    if (pos === 'right' && isHttpUrl(row.side_image_url)) {
        bodyEmbed.setThumbnail(row.side_image_url);
    }

    if (isHttpUrl(row.inline_image_url)) {
        bodyEmbed.setImage(row.inline_image_url);
    }

    if (row.footer_text) {
        bodyEmbed.setFooter({ text: String(row.footer_text).slice(0, 2048) });
    }

    embeds.push(bodyEmbed);

    if (pos === 'down' && isHttpUrl(row.side_image_url)) {
        embeds.push(new EmbedBuilder().setColor(color).setImage(row.side_image_url));
    }

    return embeds.slice(0, 10);
}

function buildPanelComponents(row) {
    const rows = [];
    const infoButtons = Array.isArray(row.info_buttons) ? row.info_buttons : [];
    const categories = Array.isArray(row.role_categories) ? row.role_categories : [];
    const placement = row.info_placement === 'inline' ? 'inline' : 'below';

    const ephemBtns = infoButtons.slice(0, 5).map((item, idx) =>
        new ButtonBuilder()
            .setCustomId(`pb_ephem_view:${row.id}:${idx}`)
            .setLabel(String(item.label || `Info ${idx + 1}`).slice(0, 80))
            .setStyle(resolveButtonStyle(item.color, ButtonStyle.Primary))
    );

    const catBtn = categories.length
        ? [
              new ButtonBuilder()
                  .setCustomId(`pb_open_role_cats:${row.id}`)
                  .setLabel(`Role Categories (${categories.length})`)
                  .setStyle(ButtonStyle.Secondary),
          ]
        : [];

    if (placement === 'inline') {
        const merged = [...catBtn, ...ephemBtns].slice(0, 5);
        if (merged.length) rows.push(new ActionRowBuilder().addComponents(merged));
    } else {
        if (catBtn.length) rows.push(new ActionRowBuilder().addComponents(catBtn));
        if (ephemBtns.length) rows.push(new ActionRowBuilder().addComponents(ephemBtns));
    }

    return rows;
}

async function publishPanelToChannel(channel, row, guildId, name) {
    const sentIds = [];

    if (row.upper_enabled && isHttpUrl(row.top_banner_url)) {
        const topMsg = await channel.send({ content: row.top_banner_url });
        sentIds.push(topMsg.id);
    }

    const mainMsg = await channel.send({
        embeds: buildEmbedsFromRow(row),
        components: buildPanelComponents(row),
    });
    sentIds.push(mainMsg.id);

    if (row.lower_enabled && isHttpUrl(row.bottom_banner_url)) {
        const botMsg = await channel.send({ content: row.bottom_banner_url });
        sentIds.push(botMsg.id);
    }

    await db.query(
        `UPDATE panel_embeds
         SET status = 'published', channel_id = $1, message_id = $2, updated_at = NOW()
         WHERE guild_id = $3 AND name = $4;`,
        [channel.id, mainMsg.id, guildId, name]
    );

    return sentIds;
}

async function deletePublishedPanelMessages(channel, row, clientUserId) {
    if (!channel?.isTextBased() || !row?.message_id) return;

    const mainMsg = await channel.messages.fetch(row.message_id).catch(() => null);
    if (!mainMsg) return;

    const nearby = await channel.messages
        .fetch({ limit: 5, around: row.message_id })
        .catch(() => null);

    const toDelete = [mainMsg];
    if (nearby) {
        const sorted = [...nearby.values()].sort(
            (a, b) => a.createdTimestamp - b.createdTimestamp
        );
        const mainIndex = sorted.findIndex((m) => m.id === mainMsg.id);

        if (mainIndex > 0) {
            const prev = sorted[mainIndex - 1];
            if (
                prev.author?.id === clientUserId &&
                row.top_banner_url &&
                prev.content.trim() === row.top_banner_url.trim()
            ) {
                toDelete.push(prev);
            }
        }

        if (mainIndex !== -1 && mainIndex < sorted.length - 1) {
            const next = sorted[mainIndex + 1];
            if (
                next.author?.id === clientUserId &&
                row.bottom_banner_url &&
                next.content.trim() === row.bottom_banner_url.trim()
            ) {
                toDelete.push(next);
            }
        }
    }

    for (const msg of toDelete) {
        await msg.delete().catch(() => {});
    }
}

function formatStudioStatus(row) {
    const cats = Array.isArray(row.role_categories) ? row.role_categories.length : 0;
    const infos = Array.isArray(row.info_buttons) ? row.info_buttons.length : 0;
    const rawPos = (row.side_position || 'right').toLowerCase();
    const pos = ['right', 'up', 'down'].includes(rawPos) ? rawPos : 'right';

    return [
        `🎛️ **Live Preview & Studio — \`${row.name}\`**`,
        `• **Color:** \`${row.color}\` | **Upper Img:** \`${row.upper_enabled && row.top_banner_url ? 'ON' : 'OFF'}\` | **Lower Img:** \`${row.lower_enabled && row.bottom_banner_url ? 'ON' : 'OFF'}\``,
        `• **Side/Up/Down Img:** \`${row.side_image_url ? pos : 'None'}\` | **Within-Panel Img:** \`${row.inline_image_url ? 'Set' : 'None'}\``,
        `• **Footer:** \`${row.footer_text ? row.footer_text.slice(0, 40) : 'None'}\` | **Role Cats:** \`${cats}\` | **Buttons:** \`${infos}/5\` (\`style: ${row.info_placement || 'below'}\`)`,
    ].join('\n');
}

function buildStudioComponents(row) {
    const row1 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`pb_toggle_upper:${row.name}`)
            .setLabel(`Upper: ${row.upper_enabled ? 'ON' : 'OFF'}`)
            .setStyle(row.upper_enabled ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(`pb_toggle_lower:${row.name}`)
            .setLabel(`Lower: ${row.lower_enabled ? 'ON' : 'OFF'}`)
            .setStyle(row.lower_enabled ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(`pb_img_modal:${row.name}`)
            .setLabel('Images (R/U/D/In)')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(`pb_hex_modal:${row.name}`)
            .setLabel('Paste Hex')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(`pb_footer_modal:${row.name}`)
            .setLabel('Footer')
            .setStyle(ButtonStyle.Secondary)
    );

    const row2 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`pb_add_info_modal:${row.name}`)
            .setLabel(`+ Button (${(row.info_buttons || []).length}/5)`)
            .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
            .setCustomId(`pb_manage_btns:${row.name}`)
            .setLabel('Edit/Remove Btns')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(`pb_add_cat_modal:${row.name}`)
            .setLabel(`+ Role Cat (${(row.role_categories || []).length})`)
            .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
            .setCustomId(`pb_manage_cats:${row.name}`)
            .setLabel('Edit/Remove Cats')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(`pb_publish_now:${row.name}`)
            .setLabel('Publish')
            .setStyle(ButtonStyle.Success)
    );

    return [row1, row2];
}

module.exports = {
    name: Events.InteractionCreate,
    async execute(interaction) {
        try {
            if (interaction.isStringSelectMenu() && interaction.customId === 'pb_access_select') {
                const chosenName = interaction.values[0];
                selectedAccessPanelByUser.set(interaction.user.id, chosenName);
                return interaction.reply({
                    content: `📌 Selected panel **\`${chosenName}\`**. Choose a channel above to spawn it there, or click **Preview Selected**, **Spawn Here**, or **Delete Panel**.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (interaction.isChannelSelectMenu() && interaction.customId === 'pb_access_spawn_channel') {
                const chosenName = selectedAccessPanelByUser.get(interaction.user.id);
                if (!chosenName) {
                    return interaction.reply({
                        content: '⚠️ Pick a panel from the **Select an existing panel** dropdown first.',
                        flags: MessageFlags.Ephemeral,
                    });
                }

                await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                const targetChannel = interaction.channels.first();
                if (!targetChannel || !targetChannel.isTextBased()) {
                    return interaction.editReply('⚠️ Pick a valid text or announcement channel.');
                }

                const res = await db.query(
                    'SELECT * FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                    [interaction.guildId, chosenName]
                );
                const row = res.rows[0];
                if (!row) {
                    return interaction.editReply(`⚠️ Panel \`${chosenName}\` no longer exists.`);
                }

                await publishPanelToChannel(targetChannel, row, interaction.guildId, chosenName);
                return interaction.editReply(`✅ Spawned **\`${chosenName}\`** in ${targetChannel}.`);
            }

            if (interaction.isModalSubmit() && interaction.customId.startsWith('pb_main_modal:')) {
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });

                const name = interaction.customId.slice('pb_main_modal:'.length);
                selectedAccessPanelByUser.set(interaction.user.id, name);

                const title = interaction.fields.getTextInputValue('pb_title').trim();
                const rawColor = interaction.fields.getTextInputValue('pb_color').trim();
                const color = isValidHex(rawColor) ? rawColor.toLowerCase() : '#dc2626';
                const topRaw = interaction.fields.getTextInputValue('pb_top_banner').trim();
                const botRaw = interaction.fields.getTextInputValue('pb_bottom_banner').trim();
                const description = interaction.fields.getTextInputValue('pb_description').trim();

                const upperEnabled = topRaw.toLowerCase() !== 'off';
                const lowerEnabled = botRaw.toLowerCase() !== 'off';
                const topBanner = upperEnabled && topRaw ? topRaw : null;
                const bottomBanner = lowerEnabled && botRaw ? botRaw : null;

                const res = await db.query(
                    `INSERT INTO panel_embeds (
                        guild_id, name, status, color, title, description,
                        top_banner_url, bottom_banner_url, upper_enabled, lower_enabled,
                        created_by, updated_at
                     )
                     VALUES ($1, $2, 'draft', $3, $4, $5, $6, $7, $8, $9, $10, NOW())
                     ON CONFLICT (guild_id, name)
                     DO UPDATE SET
                        color = EXCLUDED.color,
                        title = EXCLUDED.title,
                        description = EXCLUDED.description,
                        top_banner_url = EXCLUDED.top_banner_url,
                        bottom_banner_url = EXCLUDED.bottom_banner_url,
                        upper_enabled = EXCLUDED.upper_enabled,
                        lower_enabled = EXCLUDED.lower_enabled,
                        updated_at = NOW()
                     RETURNING *;`,
                    [
                        interaction.guildId,
                        name,
                        color,
                        title,
                        description,
                        topBanner,
                        bottomBanner,
                        upperEnabled,
                        lowerEnabled,
                        interaction.user.id,
                    ]
                );

                const row = res.rows[0];
                return interaction.editReply({
                    content: formatStudioStatus(row),
                    embeds: buildEmbedsFromRow(row),
                    components: buildStudioComponents(row),
                });
            }

            if (interaction.isButton()) {
                if (interaction.customId === 'pb_access_preview') {
                    const chosenName = selectedAccessPanelByUser.get(interaction.user.id);
                    if (!chosenName) {
                        return interaction.reply({ content: '⚠️ Pick a panel from the dropdown first.', flags: MessageFlags.Ephemeral });
                    }
                    const res = await db.query(
                        'SELECT * FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                        [interaction.guildId, chosenName]
                    );
                    const row = res.rows[0];
                    if (!row) {
                        return interaction.reply({ content: '⚠️ Panel not found.', flags: MessageFlags.Ephemeral });
                    }
                    return interaction.reply({
                        content: formatStudioStatus(row),
                        embeds: buildEmbedsFromRow(row),
                        components: buildStudioComponents(row),
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (interaction.customId === 'pb_access_spawn_here') {
                    const chosenName = selectedAccessPanelByUser.get(interaction.user.id);
                    if (!chosenName) {
                        return interaction.reply({ content: '⚠️ Pick a panel from the dropdown first.', flags: MessageFlags.Ephemeral });
                    }
                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                    const res = await db.query(
                        'SELECT * FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                        [interaction.guildId, chosenName]
                    );
                    const row = res.rows[0];
                    if (!row) {
                        return interaction.editReply('⚠️ Panel not found.');
                    }
                    await publishPanelToChannel(interaction.channel, row, interaction.guildId, chosenName);
                    return interaction.editReply(`✅ Spawned **\`${chosenName}\`** in ${interaction.channel}.`);
                }

                if (interaction.customId === 'pb_access_delete') {
                    const chosenName = selectedAccessPanelByUser.get(interaction.user.id);
                    if (!chosenName) {
                        return interaction.reply({ content: '⚠️ Pick a panel from the dropdown first.', flags: MessageFlags.Ephemeral });
                    }
                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                    const existing = await db.query(
                        'SELECT channel_id, message_id, top_banner_url, bottom_banner_url FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                        [interaction.guildId, chosenName]
                    );
                    const row = existing.rows[0];
                    if (!row) {
                        return interaction.editReply(`⚠️ Panel \`${chosenName}\` not found.`);
                    }

                    if (row.channel_id && row.message_id) {
                        const ch = await interaction.guild?.channels.fetch(row.channel_id).catch(() => null);
                        await deletePublishedPanelMessages(ch, row, interaction.client.user.id);
                    }

                    await db.query(
                        'DELETE FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                        [interaction.guildId, chosenName]
                    );
                    selectedAccessPanelByUser.delete(interaction.user.id);
                    return interaction.editReply(`🗑️ Deleted saved panel **\`${chosenName}\`** and removed its main panel and up/down banner messages.`);
                }

                const [action, name, extra] = interaction.customId.split(':');

                if (action === 'pb_toggle_upper' || action === 'pb_toggle_lower') {
                    const col = action === 'pb_toggle_upper' ? 'upper_enabled' : 'lower_enabled';
                    const res = await db.query(
                        `UPDATE panel_embeds SET ${col} = NOT ${col}, updated_at = NOW() WHERE guild_id = $1 AND name = $2 RETURNING *;`,
                        [interaction.guildId, name]
                    );
                    const row = res.rows[0];
                    return interaction.update({
                        content: formatStudioStatus(row),
                        embeds: buildEmbedsFromRow(row),
                        components: buildStudioComponents(row),
                    });
                }

                if (action === 'pb_hex_modal') {
                    const modal = new ModalBuilder()
                        .setCustomId(`pb_hex_submit:${name}`)
                        .setTitle('Paste Hex Color');
                    const hexInput = new TextInputBuilder()
                        .setCustomId('hex_code')
                        .setLabel('6-Digit Hex Code (e.g. #38bdf8)')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true)
                        .setMaxLength(7);
                    modal.addComponents(new ActionRowBuilder().addComponents(hexInput));
                    return interaction.showModal(modal);
                }

                if (action === 'pb_footer_modal') {
                    const cur = await db.query(
                        'SELECT footer_text FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                        [interaction.guildId, name]
                    );
                    const currentFooter = cur.rows[0]?.footer_text || '';

                    const modal = new ModalBuilder()
                        .setCustomId(`pb_footer_submit:${name}`)
                        .setTitle('Embed Footnote');
                    const footerInput = new TextInputBuilder()
                        .setCustomId('footer_text')
                        .setLabel('Footer Text ("clear" to remove)')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(false)
                        .setMaxLength(2048)
                        .setValue(String(currentFooter).slice(0, 2048));
                    modal.addComponents(new ActionRowBuilder().addComponents(footerInput));
                    return interaction.showModal(modal);
                }

                if (action === 'pb_img_modal') {
                    const modal = new ModalBuilder()
                        .setCustomId(`pb_img_submit:${name}`)
                        .setTitle('Images & Position');
                    const sideUrlInput = new TextInputBuilder()
                        .setCustomId('side_url')
                        .setLabel('Side/Up/Down Image URL ("clear" = off)')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(false);
                    const posInput = new TextInputBuilder()
                        .setCustomId('side_pos')
                        .setLabel('Position: right, up, or down')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(false)
                        .setValue('right');
                    const inlineUrlInput = new TextInputBuilder()
                        .setCustomId('inline_url')
                        .setLabel('Within-Panel Image URL ("clear" = off)')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(false);
                    modal.addComponents(
                        new ActionRowBuilder().addComponents(sideUrlInput),
                        new ActionRowBuilder().addComponents(posInput),
                        new ActionRowBuilder().addComponents(inlineUrlInput)
                    );
                    return interaction.showModal(modal);
                }

                if (action === 'pb_add_info_modal') {
                    const modal = new ModalBuilder()
                        .setCustomId(`pb_info_submit:${name}`)
                        .setTitle('Add Button (Max 5)');
                    const labelInput = new TextInputBuilder()
                        .setCustomId('info_label')
                        .setLabel('Button Label')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true)
                        .setMaxLength(80);
                    const colorInput = new TextInputBuilder()
                        .setCustomId('info_color')
                        .setLabel('Color: blurple, grey, green, or red')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(false)
                        .setValue('blurple');
                    const placeInput = new TextInputBuilder()
                        .setCustomId('info_place')
                        .setLabel('Placement: "inline" (inside embed) or "below"')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(false)
                        .setValue('inline');
                    const textInput = new TextInputBuilder()
                        .setCustomId('info_text')
                        .setLabel('Ephemeral Text Shown Only to Clicker')
                        .setStyle(TextInputStyle.Paragraph)
                        .setRequired(true)
                        .setMaxLength(2000);
                    modal.addComponents(
                        new ActionRowBuilder().addComponents(labelInput),
                        new ActionRowBuilder().addComponents(colorInput),
                        new ActionRowBuilder().addComponents(placeInput),
                        new ActionRowBuilder().addComponents(textInput)
                    );
                    return interaction.showModal(modal);
                }

                if (action === 'pb_manage_btns') {
                    const res = await db.query(
                        'SELECT info_buttons FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                        [interaction.guildId, name]
                    );
                    const btns = Array.isArray(res.rows[0]?.info_buttons) ? res.rows[0].info_buttons : [];
                    if (!btns.length) {
                        return interaction.reply({
                            content: 'ℹ️ No buttons on this panel yet. Click **+ Button** to add one.',
                            flags: MessageFlags.Ephemeral,
                        });
                    }

                    const selectMenu = new StringSelectMenuBuilder()
                        .setCustomId(`pb_btn_pick_manage:${name}`)
                        .setPlaceholder('Choose a button to edit or remove...')
                        .addOptions(
                            btns.map((b, idx) => ({
                                label: `${idx + 1}. ${String(b.label || `Button ${idx + 1}`).slice(0, 90)}`,
                                value: String(idx),
                                description: `Color: ${b.color || 'blurple'}`,
                            }))
                        );

                    return interaction.reply({
                        content: `🛠️ **Manage Buttons — \`${name}\`**\nPick a button below to edit its label/color/text or remove it.`,
                        components: [new ActionRowBuilder().addComponents(selectMenu)],
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (action === 'pb_edit_btn_modal') {
                    const idx = Number(extra);
                    const res = await db.query(
                        'SELECT info_buttons FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                        [interaction.guildId, name]
                    );
                    const btn = Array.isArray(res.rows[0]?.info_buttons) ? res.rows[0].info_buttons[idx] : null;
                    if (!btn) {
                        return interaction.reply({ content: '⚠️ Button not found.', flags: MessageFlags.Ephemeral });
                    }

                    const modal = new ModalBuilder()
                        .setCustomId(`pb_edit_btn_submit:${name}:${idx}`)
                        .setTitle(`Edit Button #${idx + 1}`);

                    const labelInput = new TextInputBuilder()
                        .setCustomId('edit_label')
                        .setLabel('Button Label')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true)
                        .setMaxLength(80)
                        .setValue(String(btn.label || 'Info').slice(0, 80));

                    const colorInput = new TextInputBuilder()
                        .setCustomId('edit_color')
                        .setLabel('Color: blurple, grey, green, or red')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(false)
                        .setValue(String(btn.color || 'blurple').slice(0, 20));

                    const textInput = new TextInputBuilder()
                        .setCustomId('edit_text')
                        .setLabel('Ephemeral Text Shown Only to Clicker')
                        .setStyle(TextInputStyle.Paragraph)
                        .setRequired(true)
                        .setMaxLength(2000)
                        .setValue(String(btn.text || '').slice(0, 2000));

                    modal.addComponents(
                        new ActionRowBuilder().addComponents(labelInput),
                        new ActionRowBuilder().addComponents(colorInput),
                        new ActionRowBuilder().addComponents(textInput)
                    );
                    return interaction.showModal(modal);
                }

                if (action === 'pb_remove_btn') {
                    const idx = Number(extra);
                    const cur = await db.query(
                        'SELECT info_buttons FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                        [interaction.guildId, name]
                    );
                    const list = Array.isArray(cur.rows[0]?.info_buttons) ? [...cur.rows[0].info_buttons] : [];
                    if (!list[idx]) {
                        return interaction.reply({ content: '⚠️ Button already removed.', flags: MessageFlags.Ephemeral });
                    }
                    const [removed] = list.splice(idx, 1);

                    const res = await db.query(
                        'UPDATE panel_embeds SET info_buttons = $1::jsonb, updated_at = NOW() WHERE guild_id = $2 AND name = $3 RETURNING *;',
                        [JSON.stringify(list), interaction.guildId, name]
                    );
                    const row = res.rows[0];

                    return interaction.update({
                        content: `🗑️ Removed button **${removed.label}** from \`${name}\`.\n${formatStudioStatus(row)}`,
                        embeds: buildEmbedsFromRow(row),
                        components: [],
                    });
                }

                if (action === 'pb_add_cat_modal') {
                    const modal = new ModalBuilder()
                        .setCustomId(`pb_cat_name_submit:${name}`)
                        .setTitle('Name New Role Category');
                    const catNameInput = new TextInputBuilder()
                        .setCustomId('cat_name')
                        .setLabel('Category Name (above selection box)')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true)
                        .setMaxLength(80);
                    modal.addComponents(new ActionRowBuilder().addComponents(catNameInput));
                    return interaction.showModal(modal);
                }

                if (action === 'pb_manage_cats') {
                    const res = await db.query(
                        'SELECT role_categories FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                        [interaction.guildId, name]
                    );
                    const cats = Array.isArray(res.rows[0]?.role_categories) ? res.rows[0].role_categories : [];
                    if (!cats.length) {
                        return interaction.reply({
                            content: 'ℹ️ No role categories on this panel yet. Click **+ Role Cat** to add one.',
                            flags: MessageFlags.Ephemeral,
                        });
                    }

                    const selectMenu = new StringSelectMenuBuilder()
                        .setCustomId(`pb_cat_pick_manage:${name}`)
                        .setPlaceholder('Choose a role category to edit or remove...')
                        .addOptions(
                            cats.map((c, idx) => ({
                                label: `${idx + 1}. ${String(c.name || `Category ${idx + 1}`).slice(0, 90)}`,
                                value: String(idx),
                                description: `${(c.roleIds || []).length} role(s)`,
                            }))
                        );

                    return interaction.reply({
                        content: `🏷️ **Manage Role Categories — \`${name}\`**\nPick a category below to edit its name/roles or remove it.`,
                        components: [new ActionRowBuilder().addComponents(selectMenu)],
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (action === 'pb_edit_cat_modal') {
                    const idx = Number(extra);
                    const res = await db.query(
                        'SELECT role_categories FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                        [interaction.guildId, name]
                    );
                    const cat = Array.isArray(res.rows[0]?.role_categories) ? res.rows[0].role_categories[idx] : null;
                    if (!cat) {
                        return interaction.reply({ content: '⚠️ Category not found.', flags: MessageFlags.Ephemeral });
                    }

                    const modal = new ModalBuilder()
                        .setCustomId(`pb_edit_cat_submit:${name}:${idx}`)
                        .setTitle(`Edit Category #${idx + 1}`);

                    const nameInput = new TextInputBuilder()
                        .setCustomId('edit_cat_name')
                        .setLabel('Category Name')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true)
                        .setMaxLength(80)
                        .setValue(String(cat.name || 'Category').slice(0, 80));

                    modal.addComponents(new ActionRowBuilder().addComponents(nameInput));
                    return interaction.showModal(modal);
                }

                if (action === 'pb_remove_cat') {
                    const idx = Number(extra);
                    const cur = await db.query(
                        'SELECT role_categories FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                        [interaction.guildId, name]
                    );
                    const list = Array.isArray(cur.rows[0]?.role_categories) ? [...cur.rows[0].role_categories] : [];
                    if (!list[idx]) {
                        return interaction.reply({ content: '⚠️ Category already removed.', flags: MessageFlags.Ephemeral });
                    }
                    const [removed] = list.splice(idx, 1);

                    const res = await db.query(
                        'UPDATE panel_embeds SET role_categories = $1::jsonb, updated_at = NOW() WHERE guild_id = $2 AND name = $3 RETURNING *;',
                        [JSON.stringify(list), interaction.guildId, name]
                    );
                    const row = res.rows[0];

                    return interaction.update({
                        content: `🗑️ Removed role category **${removed.name}** from \`${name}\`.\n${formatStudioStatus(row)}`,
                        embeds: buildEmbedsFromRow(row),
                        components: [],
                    });
                }

                if (action === 'pb_publish_now') {
                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                    const res = await db.query(
                        'SELECT * FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                        [interaction.guildId, name]
                    );
                    const row = res.rows[0];
                    if (!row) return interaction.editReply('⚠️ Panel not found.');

                    await publishPanelToChannel(interaction.channel, row, interaction.guildId, name);
                    return interaction.editReply(`✅ Published **\`${name}\`** in ${interaction.channel}.`);
                }

                if (action === 'pb_open_role_cats') {
                    const panelId = Number(name);
                    const res = await db.query(
                        'SELECT role_categories FROM panel_embeds WHERE id = $1 AND guild_id = $2;',
                        [panelId, interaction.guildId]
                    );
                    const cats = Array.isArray(res.rows[0]?.role_categories) ? res.rows[0].role_categories : [];
                    if (!cats.length) {
                        return interaction.reply({ content: 'ℹ️ No role categories configured.', flags: MessageFlags.Ephemeral });
                    }

                    const menu = new StringSelectMenuBuilder()
                        .setCustomId(`pb_pick_cat:${panelId}`)
                        .setPlaceholder('Choose a role category...')
                        .addOptions(
                            cats.slice(0, 25).map((c, idx) => ({
                                label: String(c.name || `Category ${idx + 1}`).slice(0, 100),
                                value: String(idx),
                                description: `${(c.roleIds || []).length} role(s) in this category`,
                            }))
                        );

                    return interaction.reply({
                        content: '🏷️ **Select a Role Category**',
                        components: [new ActionRowBuilder().addComponents(menu)],
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (action === 'pb_ephem_view') {
                    const panelId = Number(name);
                    const idx = Number(extra);
                    const res = await db.query(
                        'SELECT info_buttons FROM panel_embeds WHERE id = $1 AND guild_id = $2;',
                        [panelId, interaction.guildId]
                    );
                    const item = Array.isArray(res.rows[0]?.info_buttons) ? res.rows[0].info_buttons[idx] : null;
                    return interaction.reply({
                        content: item ? `ℹ️ **${item.label}**\n${item.text}` : 'ℹ️ No info available.',
                        flags: MessageFlags.Ephemeral,
                    });
                }
            }

            if (interaction.isModalSubmit()) {
                if (interaction.customId.startsWith('pb_hex_submit:')) {
                    const name = interaction.customId.slice('pb_hex_submit:'.length);
                    const hex = interaction.fields.getTextInputValue('hex_code').trim();
                    if (!isValidHex(hex)) {
                        return interaction.reply({ content: '⚠️ Enter a valid 6-digit hex like `#38bdf8`.', flags: MessageFlags.Ephemeral });
                    }
                    const res = await db.query(
                        'UPDATE panel_embeds SET color = $1, updated_at = NOW() WHERE guild_id = $2 AND name = $3 RETURNING *;',
                        [hex.toLowerCase(), interaction.guildId, name]
                    );
                    const row = res.rows[0];
                    return interaction.update({
                        content: formatStudioStatus(row),
                        embeds: buildEmbedsFromRow(row),
                        components: buildStudioComponents(row),
                    });
                }

                if (interaction.customId.startsWith('pb_footer_submit:')) {
                    const name = interaction.customId.slice('pb_footer_submit:'.length);
                    const raw = interaction.fields.getTextInputValue('footer_text').trim();
                    const nextFooter = !raw || raw.toLowerCase() === 'clear' ? null : raw.slice(0, 2048);

                    const res = await db.query(
                        'UPDATE panel_embeds SET footer_text = $1, updated_at = NOW() WHERE guild_id = $2 AND name = $3 RETURNING *;',
                        [nextFooter, interaction.guildId, name]
                    );
                    const row = res.rows[0];
                    return interaction.update({
                        content: formatStudioStatus(row),
                        embeds: buildEmbedsFromRow(row),
                        components: buildStudioComponents(row),
                    });
                }

                if (interaction.customId.startsWith('pb_img_submit:')) {
                    const name = interaction.customId.slice('pb_img_submit:'.length);
                    const sVal = interaction.fields.getTextInputValue('side_url').trim();
                    const pVal = (interaction.fields.getTextInputValue('side_pos').trim() || 'right').toLowerCase();
                    const iVal = interaction.fields.getTextInputValue('inline_url').trim();

                    const validPos = ['right', 'up', 'down'].includes(pVal) ? pVal : 'right';
                    const cur = await db.query('SELECT * FROM panel_embeds WHERE guild_id = $1 AND name = $2;', [interaction.guildId, name]);
                    const p = cur.rows[0];

                    const nextSideUrl = !sVal ? p.side_image_url : sVal.toLowerCase() === 'clear' ? null : sVal;
                    const nextInlineUrl = !iVal ? p.inline_image_url : iVal.toLowerCase() === 'clear' ? null : iVal;

                    const res = await db.query(
                        'UPDATE panel_embeds SET side_image_url = $1, side_position = $2, inline_image_url = $3, updated_at = NOW() WHERE guild_id = $4 AND name = $5 RETURNING *;',
                        [nextSideUrl, validPos, nextInlineUrl, interaction.guildId, name]
                    );
                    const row = res.rows[0];
                    return interaction.update({
                        content: formatStudioStatus(row),
                        embeds: buildEmbedsFromRow(row),
                        components: buildStudioComponents(row),
                    });
                }

                if (interaction.customId.startsWith('pb_info_submit:')) {
                    const name = interaction.customId.slice('pb_info_submit:'.length);
                    const label = interaction.fields.getTextInputValue('info_label').trim().slice(0, 80);
                    const colorRaw = interaction.fields.getTextInputValue('info_color').trim().toLowerCase();
                    const color = BUTTON_COLOR_MAP[colorRaw] ? colorRaw : 'blurple';
                    const text = interaction.fields.getTextInputValue('info_text').trim().slice(0, 2000);
                    const place = interaction.fields.getTextInputValue('info_place').trim().toLowerCase() === 'below' ? 'below' : 'inline';

                    const cur = await db.query('SELECT info_buttons FROM panel_embeds WHERE guild_id = $1 AND name = $2;', [interaction.guildId, name]);
                    const list = Array.isArray(cur.rows[0]?.info_buttons) ? [...cur.rows[0].info_buttons] : [];
                    if (list.length >= 5) {
                        return interaction.reply({ content: '⚠️ Max 5 buttons per panel.', flags: MessageFlags.Ephemeral });
                    }
                    list.push({ label, color, text });

                    const res = await db.query(
                        'UPDATE panel_embeds SET info_buttons = $1::jsonb, info_placement = $2, updated_at = NOW() WHERE guild_id = $3 AND name = $4 RETURNING *;',
                        [JSON.stringify(list), place, interaction.guildId, name]
                    );
                    const row = res.rows[0];
                    return interaction.update({
                        content: formatStudioStatus(row),
                        embeds: buildEmbedsFromRow(row),
                        components: buildStudioComponents(row),
                    });
                }

                if (interaction.customId.startsWith('pb_edit_btn_submit:')) {
                    const parts = interaction.customId.split(':');
                    const idx = Number(parts.pop());
                    const panelName = parts.slice(1).join(':');

                    const label = interaction.fields.getTextInputValue('edit_label').trim().slice(0, 80);
                    const colorRaw = interaction.fields.getTextInputValue('edit_color').trim().toLowerCase();
                    const color = BUTTON_COLOR_MAP[colorRaw] ? colorRaw : 'blurple';
                    const text = interaction.fields.getTextInputValue('edit_text').trim().slice(0, 2000);

                    const cur = await db.query(
                        'SELECT info_buttons FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                        [interaction.guildId, panelName]
                    );
                    const list = Array.isArray(cur.rows[0]?.info_buttons) ? [...cur.rows[0].info_buttons] : [];
                    if (!list[idx]) {
                        return interaction.reply({ content: '⚠️ Button not found.', flags: MessageFlags.Ephemeral });
                    }
                    list[idx] = { ...list[idx], label, color, text };

                    const res = await db.query(
                        'UPDATE panel_embeds SET info_buttons = $1::jsonb, updated_at = NOW() WHERE guild_id = $2 AND name = $3 RETURNING *;',
                        [JSON.stringify(list), interaction.guildId, panelName]
                    );
                    const row = res.rows[0];

                    return interaction.update({
                        content: `✅ Updated button **${label}** on \`${panelName}\`.\n${formatStudioStatus(row)}`,
                        embeds: buildEmbedsFromRow(row),
                        components: [],
                    });
                }

                if (interaction.customId.startsWith('pb_cat_name_submit:')) {
                    const panelName = interaction.customId.slice('pb_cat_name_submit:'.length);
                    const catName = interaction.fields.getTextInputValue('cat_name').trim();
                    pendingCategoryDrafts.set(interaction.user.id, { panelName, catName, editIndex: null });

                    const rolePicker = new RoleSelectMenuBuilder()
                        .setCustomId('pb_cat_roles_pick')
                        .setPlaceholder(`Select roles for "${catName}"...`)
                        .setMinValues(1)
                        .setMaxValues(10);

                    return interaction.reply({
                        content: `**${catName}**\nPick the roles that belong in this category below:`,
                        components: [new ActionRowBuilder().addComponents(rolePicker)],
                        flags: MessageFlags.Ephemeral,
                    });
                }

                if (interaction.customId.startsWith('pb_edit_cat_submit:')) {
                    const parts = interaction.customId.split(':');
                    const editIndex = Number(parts.pop());
                    const panelName = parts.slice(1).join(':');
                    const catName = interaction.fields.getTextInputValue('edit_cat_name').trim();

                    pendingCategoryDrafts.set(interaction.user.id, { panelName, catName, editIndex });

                    const rolePicker = new RoleSelectMenuBuilder()
                        .setCustomId('pb_cat_roles_pick')
                        .setPlaceholder(`Pick updated roles for "${catName}"...`)
                        .setMinValues(1)
                        .setMaxValues(10);

                    return interaction.reply({
                        content: `**${catName}**\nSelect the roles for this category below:`,
                        components: [new ActionRowBuilder().addComponents(rolePicker)],
                        flags: MessageFlags.Ephemeral,
                    });
                }
            }

            if (interaction.isStringSelectMenu() && interaction.customId.startsWith('pb_btn_pick_manage:')) {
                const panelName = interaction.customId.slice('pb_btn_pick_manage:'.length);
                const idx = Number(interaction.values[0]);

                const res = await db.query(
                    'SELECT info_buttons FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                    [interaction.guildId, panelName]
                );
                const btn = Array.isArray(res.rows[0]?.info_buttons) ? res.rows[0].info_buttons[idx] : null;
                if (!btn) {
                    return interaction.reply({ content: '⚠️ Button not found.', flags: MessageFlags.Ephemeral });
                }

                const row = new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId(`pb_edit_btn_modal:${panelName}:${idx}`)
                        .setLabel('Edit Button')
                        .setStyle(ButtonStyle.Primary),
                    new ButtonBuilder()
                        .setCustomId(`pb_remove_btn:${panelName}:${idx}`)
                        .setLabel('Remove Button')
                        .setStyle(ButtonStyle.Danger)
                );

                return interaction.update({
                    content: `Selected button **${btn.label}** (\`${btn.color || 'blurple'}\`).`,
                    components: [row],
                });
            }

            if (interaction.isStringSelectMenu() && interaction.customId.startsWith('pb_cat_pick_manage:')) {
                const panelName = interaction.customId.slice('pb_cat_pick_manage:'.length);
                const idx = Number(interaction.values[0]);

                const res = await db.query(
                    'SELECT role_categories FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                    [interaction.guildId, panelName]
                );
                const cat = Array.isArray(res.rows[0]?.role_categories) ? res.rows[0].role_categories[idx] : null;
                if (!cat) {
                    return interaction.reply({ content: '⚠️ Category not found.', flags: MessageFlags.Ephemeral });
                }

                const row = new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId(`pb_edit_cat_modal:${panelName}:${idx}`)
                        .setLabel('Edit Category & Roles')
                        .setStyle(ButtonStyle.Primary),
                    new ButtonBuilder()
                        .setCustomId(`pb_remove_cat:${panelName}:${idx}`)
                        .setLabel('Remove Category')
                        .setStyle(ButtonStyle.Danger)
                );

                return interaction.update({
                    content: `Selected role category **${cat.name}** (${(cat.roleIds || []).length} role(s)).`,
                    components: [row],
                });
            }

            if (interaction.isRoleSelectMenu() && interaction.customId === 'pb_cat_roles_pick') {
                const draft = pendingCategoryDrafts.get(interaction.user.id);
                if (!draft) {
                    return interaction.reply({ content: '⚠️ Category draft expired. Start `+ Role Cat` again.', flags: MessageFlags.Ephemeral });
                }
                pendingCategoryDrafts.delete(interaction.user.id);

                const cur = await db.query(
                    'SELECT role_categories FROM panel_embeds WHERE guild_id = $1 AND name = $2;',
                    [interaction.guildId, draft.panelName]
                );
                const cats = Array.isArray(cur.rows[0]?.role_categories) ? [...cur.rows[0].role_categories] : [];

                if (typeof draft.editIndex === 'number' && cats[draft.editIndex]) {
                    cats[draft.editIndex] = { name: draft.catName, roleIds: interaction.values };
                } else {
                    cats.push({ name: draft.catName, roleIds: interaction.values });
                }

                const res = await db.query(
                    'UPDATE panel_embeds SET role_categories = $1::jsonb, updated_at = NOW() WHERE guild_id = $2 AND name = $3 RETURNING *;',
                    [JSON.stringify(cats), interaction.guildId, draft.panelName]
                );
                const row = res.rows[0];

                return interaction.update({
                    content: `✅ Saved role category **${draft.catName}** (${interaction.values.length} role(s)) on \`${draft.panelName}\`.\n${formatStudioStatus(row)}`,
                    embeds: buildEmbedsFromRow(row),
                    components: [],
                });
            }

            if (interaction.isStringSelectMenu() && interaction.customId.startsWith('pb_pick_cat:')) {
                const panelId = Number(interaction.customId.slice('pb_pick_cat:'.length));
                const catIdx = Number(interaction.values[0]);

                const res = await db.query(
                    'SELECT role_categories FROM panel_embeds WHERE id = $1 AND guild_id = $2;',
                    [panelId, interaction.guildId]
                );
                const cat = Array.isArray(res.rows[0]?.role_categories) ? res.rows[0].role_categories[catIdx] : null;
                if (!cat) {
                    return interaction.reply({ content: '⚠️ Category not found.', flags: MessageFlags.Ephemeral });
                }

                const roleIds = (cat.roleIds || []).slice(0, 5);
                const buttons = roleIds.map((rid) => {
                    const role = interaction.guild.roles.cache.get(rid);
                    return new ButtonBuilder()
                        .setCustomId(`pb_toggle_role:${rid}`)
                        .setLabel((role ? role.name : `Role ${rid}`).slice(0, 80))
                        .setStyle(ButtonStyle.Secondary);
                });

                return interaction.reply({
                    content: `**${cat.name}**\nClick a role below to toggle it on or off:`,
                    components: buttons.length ? [new ActionRowBuilder().addComponents(buttons)] : [],
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (interaction.isButton() && interaction.customId.startsWith('pb_toggle_role:')) {
                const roleId = interaction.customId.slice('pb_toggle_role:'.length);
                const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
                const role = interaction.guild.roles.cache.get(roleId);
                if (!member || !role) {
                    return interaction.reply({ content: '⚠️ Role or member not found.', flags: MessageFlags.Ephemeral });
                }

                try {
                    if (member.roles.cache.has(role.id)) {
                        await member.roles.remove(role.id);
                        return interaction.reply({ content: `➖ Removed **${role.name}**.`, flags: MessageFlags.Ephemeral });
                    }
                    await member.roles.add(role.id);
                    return interaction.reply({ content: `➕ Added **${role.name}**.`, flags: MessageFlags.Ephemeral });
                } catch {
                    return interaction.reply({
                        content: '⚠️ Could not toggle role. Verify Kuroshio has **Manage Roles** and sits above the target role.',
                        flags: MessageFlags.Ephemeral,
                    });
                }
            }
        } catch (err) {
            console.error('[panelBuilderStudio] Interaction error:', err);
            if (interaction.deferred || interaction.replied) {
                await interaction.editReply({ content: '⚠️ Something went wrong saving that panel update.' }).catch(() => {});
            } else if (interaction.isRepliable()) {
                await interaction.reply({ content: '⚠️ Something went wrong handling that action.', flags: MessageFlags.Ephemeral }).catch(() => {});
            }
        }
    },
};