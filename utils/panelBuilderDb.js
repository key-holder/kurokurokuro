const db = require('../db');

let schemaReady = false;

async function ensurePanelSchema() {
    if (schemaReady) return;

    await db.query(`
        CREATE TABLE IF NOT EXISTS panel_embeds (
            id SERIAL PRIMARY KEY,
            guild_id VARCHAR(32) NOT NULL,
            name VARCHAR(100) NOT NULL,
            status VARCHAR(20) NOT NULL DEFAULT 'draft',
            channel_id VARCHAR(32),
            message_id VARCHAR(32),
            top_banner_url TEXT,
            bottom_banner_url TEXT,
            upper_enabled BOOLEAN NOT NULL DEFAULT TRUE,
            lower_enabled BOOLEAN NOT NULL DEFAULT TRUE,
            corner_image_url TEXT,
            corner_position VARCHAR(24) NOT NULL DEFAULT 'top-right',
            inline_image_url TEXT,
            color VARCHAR(16) NOT NULL DEFAULT '#dc2626',
            title VARCHAR(256) NOT NULL,
            description TEXT NOT NULL,
            footer_text VARCHAR(256),
            role_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
            info_buttons JSONB NOT NULL DEFAULT '[]'::jsonb,
            info_placement VARCHAR(16) NOT NULL DEFAULT 'below',
            created_by VARCHAR(32) NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (guild_id, name)
        );
    `);

    const alterStatements = [
        `ALTER TABLE panel_embeds ADD COLUMN IF NOT EXISTS upper_enabled BOOLEAN NOT NULL DEFAULT TRUE;`,
        `ALTER TABLE panel_embeds ADD COLUMN IF NOT EXISTS lower_enabled BOOLEAN NOT NULL DEFAULT TRUE;`,
        `ALTER TABLE panel_embeds ADD COLUMN IF NOT EXISTS corner_image_url TEXT;`,
        `ALTER TABLE panel_embeds ADD COLUMN IF NOT EXISTS corner_position VARCHAR(24) NOT NULL DEFAULT 'top-right';`,
        `ALTER TABLE panel_embeds ADD COLUMN IF NOT EXISTS inline_image_url TEXT;`,
        `ALTER TABLE panel_embeds ADD COLUMN IF NOT EXISTS role_categories JSONB NOT NULL DEFAULT '[]'::jsonb;`,
        `ALTER TABLE panel_embeds ADD COLUMN IF NOT EXISTS info_buttons JSONB NOT NULL DEFAULT '[]'::jsonb;`,
        `ALTER TABLE panel_embeds ADD COLUMN IF NOT EXISTS info_placement VARCHAR(16) NOT NULL DEFAULT 'below';`,
    ];

    for (const sql of alterStatements) {
        await db.query(sql);
    }

    schemaReady = true;
}

module.exports = { ensurePanelSchema };