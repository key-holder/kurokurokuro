const { Events } = require('discord.js');

const JOIN_ROLE_ID = '1515732264766406827';

module.exports = {
    name: Events.GuildMemberAdd,
    async execute(member) {
        if (member.user?.bot) return;

        try {
            await member.roles.add(JOIN_ROLE_ID, 'Assigned initial join role on server entry');
        } catch (err) {
            console.error(
                `[memberJoinRole] Failed to assign ${JOIN_ROLE_ID} to ${member.user.tag} (${member.id}):`,
                err
            );
        }
    },
};