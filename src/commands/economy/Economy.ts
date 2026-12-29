import { Category } from '@discordx/utilities';
import {
    ButtonBuilder,
    type ButtonInteraction,
    ButtonStyle,
    type CommandInteraction,
    ContainerBuilder,
    MessageFlags,
    type ModalSubmitInteraction,
    SeparatorSpacingSize,
    type StringSelectMenuInteraction,
    TextDisplayBuilder,
    type UserSelectMenuInteraction,
} from 'discord.js';
import {
    ButtonComponent,
    type Client,
    Discord,
    ModalComponent,
    SelectMenuComponent,
    Slash,
} from 'discordx';
import { Economy } from '../../utils/Economy.js';
import { attemptHeist } from '../../utils/economy/Heist.js';
import { clearEconomyViewTimer } from '../../utils/economy/SessionTimers.js';
import { RagnarokComponent } from '../../utils/Util.js';

@Discord()
@Category('Economy')
export class EconomyCommand {
    // A player can have different selections and wagers open in several panels.
    private readonly sessions = new Map<
        string,
        { instance: Economy; timer: ReturnType<typeof setTimeout> }
    >();

    @Slash({ description: 'Manage your bank, claim rewards and play economy games' })
    async economy(interaction: CommandInteraction): Promise<void> {
        const instance = new Economy(interaction.user.id);
        const message = await instance.home(interaction);
        if (!message) {
            return;
        }

        const messageId = message.id;
        const timer = setTimeout(() => {
            this.sessions.delete(messageId);
            clearEconomyViewTimer(messageId);
        }, 15 * 60_000);
        this.sessions.set(messageId, { instance, timer: timer.unref() });
    }

    private async getSession(
        interaction:
            | ButtonInteraction
            | ModalSubmitInteraction
            | StringSelectMenuInteraction
            | UserSelectMenuInteraction
    ): Promise<Economy | undefined> {
        const messageId = interaction.message?.id;
        const session = messageId ? this.sessions.get(messageId) : undefined;
        if (!session) {
            await RagnarokComponent(
                interaction,
                'Error',
                'This panel expired. Run `/economy` to open a new one.',
                true
            );
            return;
        }
        if (session.instance.userId !== interaction.user.id) {
            await RagnarokComponent(
                interaction,
                'Error',
                'This panel belongs to another player. Run `/economy` for your own controls.',
                true
            );
            return;
        }
        session.timer.refresh();
        clearEconomyViewTimer(messageId);
        return session.instance;
    }

    /**
     * Fetch the selected page
     * @param interaction - The command interaction.
     * @param client - The Discord client.
     */
    @ButtonComponent({ id: /^economy_.*/ })
    async buttonInteraction(interaction: ButtonInteraction, client: Client) {
        const instance = await this.getSession(interaction);
        if (!instance) {
            return;
        }

        const customIdParts = interaction.customId.split('_');
        if (interaction.customId.startsWith('economy_plant_confirm')) {
            await instance.processPlant(interaction);
            return;
        }
        if (interaction.customId.startsWith('economy_shop_confirm')) {
            await instance.processShopConfirm(interaction);
            return;
        }

        if (interaction.customId.startsWith('economy_shop_mode_')) {
            const [, , , mode] = customIdParts; // economy_shop_mode_buy_userId
            if (mode === 'buy' || mode === 'sell' || mode === 'upgrade') {
                await instance.setShopMode(interaction, mode as 'buy' | 'sell' | 'upgrade');
                return;
            }
        }

        const [, button] = customIdParts;
        if (!button) {
            return;
        }

        const actionMap = new Map([
            [
                'home',
                async () => {
                    await instance.home(interaction);
                },
            ],
            ['baltop', async () => instance.baltop(interaction)],
            ['deposit', async () => instance.deposit(interaction)],
            ['withdraw', async () => instance.withdraw(interaction)],
            ['claim', async () => instance.claim(interaction)],
            ['items', async () => instance.items(interaction)],
            ['gamble', async () => instance.gamble(interaction)],
            [
                'coinflip',
                async () => {
                    await instance.coinflip(interaction);
                },
            ],
            ['heist', async () => instance.heist(interaction)],
            ['farm', async () => instance.farm(interaction, client)],
            ['fish', async () => instance.fish(interaction, client)],
            ['harvest', async () => instance.harvest(interaction, client)],
            ['shop', async () => instance.shop(interaction)],
            ['plant', async () => instance.plant(interaction)],
        ]);

        const selectedAction = actionMap.get(button);

        if (selectedAction) {
            await selectedAction();
        }
    }

    /**
     * Handles modal submit event
     * @param interaction - The ModalSubmitInteraction object that represents the user's interaction with the modal.
     */
    @ModalComponent({ id: /^coinflipAmount/ })
    async modalSubmit(interaction: ModalSubmitInteraction): Promise<void> {
        const instance = await this.getSession(interaction);
        if (!instance) {
            return;
        }

        await instance.coinflip(interaction);
    }

    @ModalComponent({ id: /^economy_withdraw_modal_.*/ })
    async withdrawModal(interaction: ModalSubmitInteraction): Promise<void> {
        const instance = await this.getSession(interaction);
        if (!instance) {
            return;
        }

        const amountInput = interaction.fields.getTextInputValue('withdrawAmount');
        await instance.processWithdraw(interaction, amountInput);
    }

    @SelectMenuComponent({ id: /^economy_shop_action_select_.*/ })
    async onShopActionSelect(interaction: StringSelectMenuInteraction): Promise<void> {
        const instance = await this.getSession(interaction);
        if (!instance) {
            return;
        }

        const [selected] = interaction.values;
        if (!selected) {
            await instance.shop(interaction, 'No option selected.');
            return;
        }
        await instance.processShopAction(interaction, selected);
    }

    @SelectMenuComponent({ id: /^economy_shop_qty_select_.*/ })
    async onShopQuantitySelect(interaction: StringSelectMenuInteraction): Promise<void> {
        const instance = await this.getSession(interaction);
        if (!instance) {
            return;
        }

        const [selected] = interaction.values;
        if (!selected) {
            await instance.shop(interaction);
            return;
        }
        await instance.setShopQuantity(interaction, selected);
    }

    @SelectMenuComponent({ id: /^economy_plant_crop_select_.*/ })
    async onPlantCropSelect(interaction: StringSelectMenuInteraction): Promise<void> {
        const instance = await this.getSession(interaction);
        if (!instance) {
            return;
        }

        const [selected] = interaction.values;
        if (!(selected && ['corn', 'wheat', 'potato', 'tomato'].includes(selected))) {
            await instance.plant(interaction, 'Invalid crop selection.');
            return;
        }
        await instance.setPlantCrop(
            interaction,
            selected as 'corn' | 'wheat' | 'potato' | 'tomato'
        );
    }

    @SelectMenuComponent({ id: /^economy_plant_amount_select_.*/ })
    async onPlantAmountSelect(interaction: StringSelectMenuInteraction): Promise<void> {
        const instance = await this.getSession(interaction);
        if (!instance) {
            return;
        }

        const [selected] = interaction.values;
        if (!selected) {
            await instance.plant(interaction);
            return;
        }
        await instance.setPlantAmount(interaction, selected);
    }

    /**
     * Handles heist target selection
     * @param interaction - The UserSelectMenuInteraction object
     * @param client - The Discord client
     */
    @SelectMenuComponent({ id: /^heist_target_select_.*/ })
    async heistTargetSelect(interaction: UserSelectMenuInteraction): Promise<void> {
        const instance = await this.getSession(interaction);
        if (!instance) {
            return;
        }

        const showHeistResult = async (statusLabel: string, statusMessage: string) => {
            const resultContainer = new ContainerBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(`## 🏴‍☠️ ${statusLabel}`)
                )
                .addSeparatorComponents((separator) =>
                    separator.setSpacing(SeparatorSpacingSize.Small)
                )
                .addTextDisplayComponents(new TextDisplayBuilder().setContent(`> ${statusMessage}`))
                .addSeparatorComponents((separator) =>
                    separator.setSpacing(SeparatorSpacingSize.Small)
                )
                .addActionRowComponents((row) =>
                    row.addComponents(
                        ButtonBuilder.from(instance.homeButton.toJSON())
                            .setDisabled(false)
                            .setStyle(ButtonStyle.Primary)
                    )
                );

            await interaction.editReply({
                components: [resultContainer],
                files: [],
                flags: MessageFlags.IsComponentsV2,
            });
        };

        const selectedUser = interaction.users.first();
        if (!selectedUser) {
            await RagnarokComponent(interaction, 'Error', 'No user selected.', true);
            return;
        }

        if (selectedUser.id === interaction.user.id) {
            await RagnarokComponent(
                interaction,
                'Error',
                "You can't target yourself in a heist!",
                true
            );
            return;
        }

        if (selectedUser.bot) {
            await RagnarokComponent(
                interaction,
                'Error',
                "You can't target bots in a heist!",
                true
            );
            return;
        }

        await interaction.deferUpdate();
        const result = await attemptHeist(interaction, selectedUser);
        if (!result.ok) {
            await interaction.followUp({ content: result.message, flags: MessageFlags.Ephemeral });
            return;
        }

        const successMessages = [
            `You held ${selectedUser} at gun-point and stole 💰`,
            `You stabbed ${selectedUser} and took 💰`,
            `You tricked ${selectedUser} into giving you 💰`,
            `You pick-pocketed ${selectedUser} and snagged 💰`,
            `You pulled off a daring heist on ${selectedUser} and secured 💰`,
            `You hacked ${selectedUser}'s wallet and siphoned 💰`,
        ];

        const failMessages = [
            `${selectedUser} over-powered you and took 💰`,
            `${selectedUser} knew karate and reversed the mugging, costing you 💰`,
            `You were outsmarted by ${selectedUser} and lost 💰`,
            `${selectedUser} had backup and you dropped 💰 while fleeing`,
            `You slipped up and ${selectedUser} nabbed 💰 from you`,
        ];

        if (result.won) {
            const { amount: stealAmount, autoDeposit: hasAutoDeposit } = result;
            const msg =
                successMessages[Math.floor(Math.random() * successMessages.length)] +
                ` \`${stealAmount.toLocaleString('en')}\`.` +
                (hasAutoDeposit ? ' Auto-deposited to bank.' : '');

            await showHeistResult('Heist Victory', `✅ ${msg}`);
        } else {
            const lossAmount = result.amount;
            const msg =
                lossAmount > 0
                    ? failMessages[Math.floor(Math.random() * failMessages.length)] +
                      ` \`${lossAmount.toLocaleString('en')}\`.`
                    : 'Your target escaped. You lost no coins.';

            await showHeistResult('Heist Defeat', `❌ ${msg}`);
        }
    }
}
