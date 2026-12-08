function isValidTimeZone(tz) {
    if (!tz || typeof tz !== 'string') return false;
    try {
        Intl.DateTimeFormat('en-US', { timeZone: tz.trim() });
        return true;
    } catch {
        return false;
    }
}

function formatUserLocalTime(tz, now = new Date()) {
    if (!isValidTimeZone(tz)) return null;
    const cleanTz = tz.trim();
    const timeStr = new Intl.DateTimeFormat('en-US', {
        timeZone: cleanTz,
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
    }).format(now);

    return `${cleanTz} (${timeStr})`;
}

module.exports = {
    isValidTimeZone,
    formatUserLocalTime,
};