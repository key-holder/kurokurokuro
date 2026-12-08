const { Pool } = require('pg');

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: {
        rejectUnauthorized: false,
    },
});

async function initDB() {
    const client = await pool.connect();
    try {
        await client.query(`
            CREATE TABLE IF NOT EXISTS users (
                user_id VARCHAR(32) PRIMARY KEY,
                username VARCHAR(64),
                balance INTEGER DEFAULT 100,
                exp INTEGER DEFAULT 0,
                level INTEGER DEFAULT 1,
                message_count INTEGER DEFAULT 0,
                bg_url TEXT,
                bg_blur BOOLEAN DEFAULT TRUE,
                font_choice VARCHAR(24) DEFAULT 'modern',
                bio VARCHAR(200) DEFAULT 'Riding the Kuroshio current.',
                exp_bar_color VARCHAR(16) DEFAULT '#38bdf8',
                outline_color VARCHAR(16) DEFAULT '#7dd3fc',
                text_color VARCHAR(16) DEFAULT '#f8fafc',
                username_color VARCHAR(16) DEFAULT '#ffffff',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            ALTER TABLE users ADD COLUMN IF NOT EXISTS exp INTEGER DEFAULT 0;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS level INTEGER DEFAULT 1;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS message_count INTEGER DEFAULT 0;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS bg_url TEXT;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS bg_blur BOOLEAN DEFAULT TRUE;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS font_choice VARCHAR(24) DEFAULT 'modern';
            ALTER TABLE users ADD COLUMN IF NOT EXISTS bio VARCHAR(200) DEFAULT 'Riding the Kuroshio current.';
            ALTER TABLE users ADD COLUMN IF NOT EXISTS exp_bar_color VARCHAR(16) DEFAULT '#38bdf8';
            ALTER TABLE users ADD COLUMN IF NOT EXISTS outline_color VARCHAR(16) DEFAULT '#7dd3fc';
            ALTER TABLE users ADD COLUMN IF NOT EXISTS text_color VARCHAR(16) DEFAULT '#f8fafc';
            ALTER TABLE users ADD COLUMN IF NOT EXISTS username_color VARCHAR(16) DEFAULT '#ffffff';

            CREATE TABLE IF NOT EXISTS level_roles (
                guild_id VARCHAR(32) NOT NULL,
                milestone_level INTEGER NOT NULL,
                role_id VARCHAR(32) NOT NULL,
                PRIMARY KEY (guild_id, milestone_level)
            );

            CREATE TABLE IF NOT EXISTS jtc_settings (
                guild_id VARCHAR(32) PRIMARY KEY,
                lobby_channel_id VARCHAR(32) NOT NULL,
                category_id VARCHAR(32)
            );

            CREATE TABLE IF NOT EXISTS temp_voice_channels (
                channel_id VARCHAR(32) PRIMARY KEY,
                guild_id VARCHAR(32) NOT NULL,
                owner_id VARCHAR(32) NOT NULL,
                is_locked BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS vc_managers (
                channel_id VARCHAR(32) NOT NULL,
                user_id VARCHAR(32) NOT NULL,
                granted_by VARCHAR(32) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (channel_id, user_id)
            );
        `);
        console.log('🌊 Connected to Neon PostgreSQL and verified tables.');
    } finally {
        client.release();
    }
}

module.exports = {
    query: (text, params) => pool.query(text, params),
    initDB,
};