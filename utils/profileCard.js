const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { getFontFamily } = require('./fonts');
const { formatUserLocalTime } = require('./timezone');

function sanitizeHexColor(hex, fallback) {
    if (typeof hex !== 'string') return fallback;
    const trimmed = hex.trim();
    const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
    return /^#[0-9a-fA-F]{6}$/.test(withHash) ? withHash : fallback;
}

function computeServerDays(joinedTimestamp, fallbackDays = 0) {
    if (typeof joinedTimestamp === 'number' && Number.isFinite(joinedTimestamp) && joinedTimestamp > 0) {
        return Math.max(0, Math.floor((Date.now() - joinedTimestamp) / 86_400_000));
    }
    return Math.max(0, Math.floor(Number(fallbackDays) || 0));
}

function wrapText(ctx, text, maxWidth) {
    const words = (text || '').split(/\s+/).filter(Boolean);
    if (words.length === 0) return [''];

    const lines = [];
    let currentLine = words[0];

    for (let i = 1; i < words.length; i++) {
        const testLine = `${currentLine} ${words[i]}`;
        if (ctx.measureText(testLine).width <= maxWidth) {
            currentLine = testLine;
        } else {
            lines.push(currentLine);
            currentLine = words[i];
        }
    }
    lines.push(currentLine);
    return lines.slice(0, 2);
}

async function renderProfileCard({
    username,
    handle = '',
    avatarUrl,
    level,
    exp,
    requiredExp,
    messageCount,
    daysInServer,
    joinedTimestamp,
    timezone = null,
    timezoneHidden = false,
    bgUrl,
    bgBlur = true,
    fontChoice = 'modern',
    bio = 'Riding the Kuroshio current.',
    expBarColor = '#38bdf8',
    outlineColor = '#7dd3fc',
    textColor = '#f8fafc',
    usernameColor = '#ffffff',
}) {
    const width = 860;
    const height = 310;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    const fontStack = getFontFamily(fontChoice);
    const barColor = sanitizeHexColor(expBarColor, '#38bdf8');
    const borderColor = sanitizeHexColor(outlineColor, '#7dd3fc');
    const letterColor = sanitizeHexColor(textColor, '#f8fafc');
    const nameColor = sanitizeHexColor(usernameColor, '#ffffff');
    const actualDays = computeServerDays(joinedTimestamp, daysInServer);
    const formattedTz = !timezoneHidden ? formatUserLocalTime(timezone) : null;

    // 1. Background (Custom image if available, otherwise Kuroshio ocean gradient)
    let drewCustomBg = false;
    if (bgUrl) {
        try {
            const bgImg = await loadImage(bgUrl);
            ctx.save();
            if (bgBlur) {
                ctx.filter = 'blur(10px)';
            }
            const pad = bgBlur ? 24 : 0;
            ctx.drawImage(bgImg, -pad, -pad, width + pad * 2, height + pad * 2);
            ctx.restore();
            drewCustomBg = true;
        } catch {
            drewCustomBg = false;
        }
    }

    if (!drewCustomBg) {
        const bgGrad = ctx.createLinearGradient(0, 0, width, height);
        bgGrad.addColorStop(0, '#09192f');
        bgGrad.addColorStop(0.55, '#0e335b');
        bgGrad.addColorStop(1, '#12547d');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, width, height);
    }

    // Subtle dark scrim for contrast
    ctx.fillStyle = drewCustomBg ? 'rgba(6, 15, 30, 0.55)' : 'rgba(6, 15, 30, 0.18)';
    ctx.fillRect(0, 0, width, height);

    // Outer frame outline
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 2;
    ctx.strokeRect(12, 12, width - 24, height - 24);

    // 2. Avatar + outline ring
    const avatarSize = 136;
    const avatarX = 38;
    const avatarY = 44;

    ctx.save();
    ctx.beginPath();
    ctx.arc(avatarX + avatarSize / 2, avatarY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    try {
        const avatarImg = await loadImage(avatarUrl);
        ctx.drawImage(avatarImg, avatarX, avatarY, avatarSize, avatarSize);
    } catch {
        ctx.fillStyle = '#1e40af';
        ctx.fillRect(avatarX, avatarY, avatarSize, avatarSize);
    }
    ctx.restore();

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(avatarX + avatarSize / 2, avatarY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2);
    ctx.stroke();

    // 3. Display Name, Small Discord @Username, Level, and Stats
    ctx.fillStyle = nameColor;
    ctx.font = `bold 30px ${fontStack}`;
    ctx.fillText((username || '').slice(0, 22), 202, 66);

    if (handle) {
        const cleanHandle = handle.startsWith('@') ? handle : `@${handle}`;
        ctx.fillStyle = letterColor;
        ctx.font = `14px ${fontStack}`;
        ctx.fillText(cleanHandle.slice(0, 28), 202, 86);
    }

    ctx.fillStyle = barColor;
    ctx.font = `bold 23px ${fontStack}`;
    ctx.fillText(`LVL ${level}`, 715, 66);

    ctx.fillStyle = letterColor;
    ctx.font = `16px ${fontStack}`;
    ctx.fillText(`💬 Chats: ${messageCount.toLocaleString()}`, 202, 114);
    if (formattedTz) {
        ctx.fillText(`🕒 ${formattedTz}`, 565, 114);
    }

    // 4. EXP Progress Bar
    const pct = Math.max(0, Math.min(1, requiredExp > 0 ? exp / requiredExp : 0));
    ctx.fillStyle = letterColor;
    ctx.font = `17px ${fontStack}`;
    ctx.fillText(`EXP: ${exp} / ${requiredExp} (${Math.round(pct * 100)}%)`, 202, 146);

    const barX = 202;
    const barY = 158;
    const barW = 615;
    const barH = 22;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, barH, 11);
    ctx.fill();

    const fillW = Math.max(barH, Math.round(barW * pct));
    ctx.fillStyle = barColor;
    ctx.beginPath();
    ctx.roundRect(barX, barY, fillW, barH, 11);
    ctx.fill();

    // 5. Description Box
    const boxX = 38;
    const boxY = 198;
    const boxW = 779;
    const boxH = 82;

    ctx.fillStyle = 'rgba(9, 25, 47, 0.78)';
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, 12);
    ctx.fill();

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = barColor;
    ctx.font = `bold 13px ${fontStack}`;
    ctx.fillText('DESCRIPTION', boxX + 16, boxY + 22);

    ctx.fillStyle = letterColor;
    ctx.font = `17px ${fontStack}`;
    const lines = wrapText(ctx, bio, boxW - 32);
    lines.forEach((line, idx) => {
        ctx.fillText(line, boxX + 16, boxY + 46 + idx * 22);
    });

    return canvas.toBuffer('image/png');
}

module.exports = { renderProfileCard };
