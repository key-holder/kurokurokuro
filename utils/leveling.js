const db = require('../db');

const MILESTONE_LEVELS = [5, 10, 30, 50, 65, 75, 85, 100];

// EXP needed to go from `level` to `level + 1` (works cleanly starting at level 0)
function getRequiredExpForLevel(level) {
    const safeLevel = Math.max(0, Math.floor(Number(level) || 0));
    return 100 + safeLevel * 45;
}

function getHighestMilestone(level) {
    let highest = null;
    for (const m of MILESTONE_LEVELS) {
        if (level >= m) highest = m;
    }
    return highest;
}

async function syncMilestoneRoles(member, currentLevel) {
    if (!member || !member.guild) return null;

    const res = await db.query(
        'SELECT milestone_level, role_id FROM level_roles WHERE guild_id = $1;',
        [member.guild.id]
    );
    if (res.rows.length === 0) return null;

    const highestMilestone = getHighestMilestone(currentLevel);
    const targetRoleId = highestMilestone
        ? res.rows.find((r) => r.milestone_level === highestMilestone)?.role_id || null
        : null;

    const allConfiguredRoleIds = new Set(res.rows.map((r) => r.role_id));
    const rolesToRemove = [...allConfiguredRoleIds].filter((id) => id !== targetRoleId);

    if (rolesToRemove.length > 0) {
        await member.roles.remove(rolesToRemove, 'Level milestone role progression').catch(() => {});
    }

    if (targetRoleId && !member.roles.cache.has(targetRoleId)) {
        await member.roles.add(targetRoleId, `Reached level milestone ${highestMilestone}`).catch(() => {});
        return highestMilestone;
    }

    return null;
}

module.exports = {
    MILESTONE_LEVELS,
    getRequiredExpForLevel,
    getHighestMilestone,
    syncMilestoneRoles,
};