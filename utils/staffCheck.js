const ALLOWED_ROLES = ['admin', 'curator'];

function hasStaffRole(interaction) {
    if (!interaction.inGuild() || !interaction.member) {
        return false;
    }

    const memberRoles = interaction.member.roles.cache;
    return memberRoles.some((role) =>
        ALLOWED_ROLES.includes(role.name.toLowerCase())
    );
}

module.exports = { hasStaffRole };