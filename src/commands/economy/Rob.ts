import { Category } from '@discordx/utilities';
import {
    ApplicationCommandOptionType,
    type CommandInteraction,
    type GuildMember,
    type User,
} from 'discord.js';
import { Discord, Slash, SlashOption } from 'discordx';
import { attemptHeist } from '../../utils/economy/Heist.js';
import { RagnarokComponent } from '../../utils/Util.js';

@Discord()
@Category('Economy')
export class Rob {
    /**
     * Attempt to steal money from a user
     * @param interaction - The command interaction.
     * @param client - The Discord client.
     * @param user - User to steal from
     */
    @Slash({ description: 'Attempt to steal money from a user' })
    async rob(
        @SlashOption({
            description: 'User to steal from',
            name: 'user',
            required: true,
            type: ApplicationCommandOptionType.User,
        })
        user: GuildMember | User,
        interaction: CommandInteraction
    ): Promise<void> {
        if (!('user' in user) || user.user.bot || user.id === interaction.user.id) {
            await RagnarokComponent(
                interaction,
                'Error',
                'Choose another player in this server.',
                true
            );
            return;
        }
        await interaction.deferReply();
        const result = await attemptHeist(interaction, user.user);
        if (!result.ok) {
            await RagnarokComponent(interaction, 'Error', result.message, true);
            return;
        }
        const { amount: stealAmount, autoDeposit: hasAutoDeposit } = result;
        if (result.won) {
            const succMessage = [
                // 30
                `You held ${user} at gun-point and stole 💰 \`${stealAmount.toLocaleString('en')}\`.`,
                `You stabbed ${user} and took 💰 \`${stealAmount.toLocaleString('en')}\` from their wallet.`,
                `You hired someone to mug ${user}, you received 💰 \`${stealAmount.toLocaleString('en')}\`.`,
                `${user} said they watch anime, you kicked them in the face and took 💰 \`${stealAmount.toLocaleString('en')}\`.`,
                `You snuck up on ${user} and pick-pocketed 💰 \`${stealAmount.toLocaleString('en')}\`.`,
                `*slaps ${user} with a large trout*, they dropped 💰 \`${stealAmount.toLocaleString('en')}\`.`,
                `You tricked ${user} into giving you 💰 \`${stealAmount.toLocaleString('en')}\`.`,
                `You petrified ${user}, they ran away and dropped 💰 \`${stealAmount.toLocaleString('en')}\`.`,
                `You went to ${user}'s house and stole his college fund worth 💰 \`${stealAmount.toLocaleString('en')}\`.`,
                `You noticed ${user} was drunk so you stole 💰 \`${stealAmount.toLocaleString('en')}\` from them.`,
                `${user} tried to mug you, but you had an uno reverse card. You stole 💰 \`${stealAmount.toLocaleString(
                    'en'
                )}\` from them.`,
                `You successfully snuck into ${user}'s vault and made off with 💰 ${stealAmount.toLocaleString('en')}.`,
                `You and your crew pulled off a daring heist, robbing ${user}'s safe and getting away with 💰 ${stealAmount.toLocaleString(
                    'en'
                )}.`,
                `You hacked into ${user}'s accounts and transferred 💰 ${stealAmount.toLocaleString('en')} into your own account.`,
                `You disguised yourself as a delivery person and stole 💰 ${stealAmount.toLocaleString(
                    'en'
                )} from ${user}'s company's safe.`,
                `You masterminded a successful con, tricking ${user} into giving up 💰 ${stealAmount.toLocaleString('en')}.`,
                `You pulled off a high-stakes heist, successfully stealing 💰 ${stealAmount.toLocaleString(
                    'en'
                )} from ${user}'s casino.`,
                `You led your team of thieves to success, making off with 💰 ${stealAmount.toLocaleString(
                    'en'
                )} from ${user}'s mansion.`,
                `You infiltrated ${user}'s organization and made off with a cool 💰 ${stealAmount.toLocaleString('en')}`,
                `You pulled off the perfect heist, stealing 💰 ${stealAmount.toLocaleString(
                    'en'
                )} from ${user}'s high-security vault.`,
                `You disguised yourself as a janitor and stole 💰 ${stealAmount.toLocaleString('en')} from ${user}'s office.`,
                `You used your charm and wit to swindle 💰 ${stealAmount.toLocaleString('en')} from ${user}.`,
                `You robbed ${user}'s armored car and made off with 💰 ${stealAmount.toLocaleString('en')}`,
                `You successfully pulled off a cyber heist, stealing 💰 ${stealAmount.toLocaleString(
                    'en'
                )} from ${user}'s online accounts.`,
                `You and your team executed a flawless heist, stealing 💰 ${stealAmount.toLocaleString(
                    'en'
                )} from ${user}'s high-end jewelry store.`,
                `You posed as a wealthy investor and swindled 💰 ${stealAmount.toLocaleString('en')} from ${user}.`,
                `You robbed ${user}'s train and made off with 💰 ${stealAmount.toLocaleString('en')}`,
                `You successfully hacked ${user}'s accounts and transferred 💰 ${stealAmount.toLocaleString(
                    'en'
                )} to your own accounts.`,
                `You pulled off a daring heist and made off with 💰 ${stealAmount.toLocaleString('en')} from ${user}'s Bank.`,
                `You outsmarted ${user} and stole <:coin:706659001164628016> ${stealAmount.toLocaleString('en')}`,
            ];

            await RagnarokComponent(
                interaction,
                'Success',
                `${succMessage[Math.floor(Math.random() * succMessage.length)]}${
                    hasAutoDeposit ? ' Auto-deposited to your bank.' : ''
                }`
            );
        } else {
            const failMessage = [
                // 13
                `You tried to mug ${user} but they over-powered you${
                    stealAmount > 0 ? ` and took 💰 \`${stealAmount.toLocaleString('en')}\`.` : '.'
                }`,
                `You held ${user} at knife point but they knew Karate${
                    stealAmount > 0
                        ? ` and stole your lunch money 💰 \`${stealAmount.toLocaleString('en')}\`.`
                        : '.'
                }`,
                `You challenged ${user} to a 1v1 and lost${stealAmount > 0 ? ` 💰 \`${stealAmount.toLocaleString('en')}\`.` : '.'}`,
                `You hired someone to mug ${user}${
                    stealAmount > 0
                        ? ` but they mugged you instead and took 💰 \`${stealAmount.toLocaleString('en')}\`.`
                        : ` ${user} fought him off.`
                }`,
                `You tried to stab ${user}, but they said 'no u'${
                    stealAmount > 0
                        ? ` and you stabbed yourself. You lost 💰 \`${stealAmount.toLocaleString('en')}\`.`
                        : ' and walked away.'
                }`,
                `You tried to steal from ${user} but they caught you${
                    stealAmount > 0
                        ? ` and they took 💰 \`${stealAmount.toLocaleString('en')}\` from you.`
                        : ", they simply said 'pathetic' and walked away."
                }`,
                `You asked ${user} for financial advice and lost 💰 \`${stealAmount.toLocaleString('en')}\`.`,
                `${user} had a gun and you did not... They stole 💰 \`${stealAmount.toLocaleString('en')}\` from you.`,
                `You tried to mug ${user} but they were too drunk to fight back. They stole 💰 \`${stealAmount.toLocaleString(
                    'en'
                )}\`.`,
                `You tried to mug ${user} but they shot you. You lost 💰 \`${stealAmount.toLocaleString('en')}\`.`,
                `${user} was drunk and you tried to mug them. You stabbed yourself and lost 💰 \`${stealAmount.toLocaleString(
                    'en'
                )}\`.`,
                `You tried to mug ${user} but they were too drunk to fight back. You tried to stab them, but they said 'no u' and you stabbed yourself. You lost 💰 \`${stealAmount.toLocaleString(
                    'en'
                )}\`.`,
                `${user} was a ninja and you tried to steal from them. They threw you out the window and stole 💰 \`${stealAmount.toLocaleString(
                    'en'
                )}\`.`,
            ];

            await RagnarokComponent(
                interaction,
                'Fail',
                `${failMessage[Math.floor(Math.random() * failMessage.length)]}`
            );
        }
    }
}
