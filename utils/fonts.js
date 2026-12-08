const path = require('node:path');
const fs = require('node:fs');
const { GlobalFonts } = require('@napi-rs/canvas');

const FONTS_DIR = path.join(__dirname, '..', 'fonts');

// To add a new font:
// 1. Put the .ttf or .otf file inside ./fonts/
// 2. Add an entry here (key = dropdown value, label = shown in Discord, file = filename in ./fonts/)
const FONT_SOURCES = {
    modern: {
        label: 'Apple Garamond',
        file: 'AppleGaramond.ttf',
        fallback: 'sans-serif',
    },
    serif: {
        label: 'Cloister Black',
        file: 'CloisterBlack.ttf',
        fallback: 'serif',
    },
    mono: {
        label: 'LEMON MILK-BOLD/ITALIC',
        file: 'LEMONMILK-BoldItalic.otf',
        fallback: 'monospace',
    },
};

const FONT_MAP = {};

function registerCustomFonts() {
    if (!fs.existsSync(FONTS_DIR)) {
        fs.mkdirSync(FONTS_DIR, { recursive: true });
    }

    for (const [key, cfg] of Object.entries(FONT_SOURCES)) {
        const familyName = `KuroshioFont_${key}`;
        const fullPath = path.join(FONTS_DIR, cfg.file);
        let loaded = false;

        if (fs.existsSync(fullPath)) {
            loaded = GlobalFonts.registerFromPath(fullPath, familyName);
        }

        if (!loaded) {
            console.warn(`[fonts] Could not load "${cfg.file}" at ${fullPath} — falling back to ${cfg.fallback}`);
        }

        FONT_MAP[key] = {
            label: cfg.label,
            family: familyName,
            stack: loaded ? `"${familyName}", ${cfg.fallback}` : cfg.fallback,
        };
    }
}

// Register immediately when required, and safe to call again on startup
registerCustomFonts();

function getFontFamily(fontKey) {
    return (FONT_MAP[fontKey] || FONT_MAP.modern)?.stack || 'sans-serif';
}

module.exports = {
    FONT_MAP,
    registerCustomFonts,
    getFontFamily,
};