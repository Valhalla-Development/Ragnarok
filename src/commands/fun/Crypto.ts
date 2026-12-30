import { Category } from '@discordx/utilities';
import axios from 'axios';
// @ts-expect-error no type file available for this package
import cryptocurrencies from 'cryptocurrencies';
import {
    ApplicationCommandOptionType,
    type CommandInteraction,
    ContainerBuilder,
    MessageFlags,
    SeparatorSpacingSize,
    TextDisplayBuilder,
} from 'discord.js';
import { Discord, Slash, SlashOption } from 'discordx';
import { capitalise, RagnarokComponent } from '../../utils/Util.js';

@Discord()
@Category('Fun')
export class Crypto {
    /**
     * Fetches specified cryptocurrency price
     * @param interaction - The command interaction.
     * @param client - The Discord client.
     * @param crypto - Crypto price to fetch
     * @param currency - Optional currency to use (defaults to USD)
     */
    @Slash({ description: 'Fetches specified cryptocurrency price' })
    async crypto(
        @SlashOption({
            description: 'Specify the cryptocurrency to fetch price for',
            name: 'crypto',
            required: true,
            type: ApplicationCommandOptionType.String,
        })
        crypto: string,
        @SlashOption({
            description: 'Specify the currency to use (optional)',
            name: 'currency',
            type: ApplicationCommandOptionType.String,
        })
        currency: string | undefined,
        interaction: CommandInteraction
    ): Promise<void> {
        const symbolDict: { [key: string]: string } = {
            AED: 'د.إ',
            BDT: '৳',
            BHD: 'BD',
            BTC: '₿',
            CNY: '¥',
            CZK: 'Kč',
            DKK: 'kr.',
            ETH: 'Ξ',
            EUR: '€',
            GBP: '£',
            HUF: 'Ft',
            IDR: 'Rp',
            ILS: '₪',
            INR: '₹',
            JPY: '¥',
            KRW: '₩',
            KWD: 'KD',
            LKR: 'රු',
            LTC: 'Ł',
            MMK: 'K',
            MYR: 'RM',
            NOK: 'kr',
            PHP: '₱',
            PKR: 'Rs',
            PLN: 'zł',
            RUB: '₽',
            SAR: 'SR',
            SEK: 'kr',
            THB: '฿',
            TRY: '₺',
            USD: '$',
            VEF: 'Bs.',
            VND: '₫',
            XAG: 'XAG',
            XAU: 'XAU',
            XDR: 'SDR',
            ZAR: 'R',
        };

        const currencyUpperCase = currency ? currency.toUpperCase() : 'USD';
        const cryptoUpperCase = crypto.toUpperCase();

        if (currency && !symbolDict[currency.toUpperCase()]) {
            await RagnarokComponent(interaction, 'Error', 'Please enter a valid currency!', true);
            return;
        }

        const cryptoType = cryptocurrencies[cryptoUpperCase];
        if (!cryptoType) {
            await RagnarokComponent(
                interaction,
                'Error',
                'Please enter a valid cryptocurrency!',
                true
            );
            return;
        }

        await interaction.deferReply();

        // Fetch cryptocurrency data from the API
        try {
            const rawResponse = await axios.get('https://api.coingecko.com/api/v3/coins/markets', {
                timeout: 8000,
                params: {
                    ids: cryptoType.toLowerCase(),
                    vs_currency: currencyUpperCase.toLowerCase(),
                },
            });

            const content = rawResponse.data;

            // Check if the response contains valid data
            if (!Array.isArray(content) || content.length === 0 || !content[0].id) {
                await RagnarokComponent(
                    interaction,
                    'Error',
                    'Please enter a valid cryptocurrency!'
                );
                return;
            }

            // Extract relevant data from the response
            const {
                current_price: currentPrice = 'N/A',
                market_cap: marketCap = 'N/A',
                high_24h: high24 = 'N/A',
                low_24h: low24 = 'N/A',
                price_change_24h: pricech24 = 'N/A',
                price_change_percentage_24h: priceper24 = 'N/A',
                id,
                symbol,
            } = content[0];

            const format = (value: unknown, unit = symbolDict[currencyUpperCase] ?? '') =>
                typeof value === 'number' && Number.isFinite(value)
                    ? `${unit}${value.toLocaleString('en', { maximumSignificantDigits: 8 })}`
                    : 'N/A';

            const header = new TextDisplayBuilder().setContent(
                [
                    '# 💹 Crypto Snapshot',
                    `> **${capitalise(id)} (${symbol.toUpperCase()})**`,
                    `> 💰 Price: ${format(currentPrice)}`,
                    `> 📊 Change 24h: ${format(pricech24)} (${format(priceper24, '')}${typeof priceper24 === 'number' ? '%' : ''})`,
                ].join('\n')
            );

            const history = new TextDisplayBuilder().setContent(
                [
                    '## 🧾 Market History',
                    '',
                    `> 💸 Market Cap: ${format(marketCap)}`,
                    `> 🔼 High (24h): ${format(high24)}`,
                    `> 🔽 Low (24h): ${format(low24)}`,
                    `> 🔃 Updated: <t:${Math.round(Date.now() / 1000)}:R>`,
                ].join('\n')
            );

            const container = new ContainerBuilder()
                .addTextDisplayComponents(header)
                .addSeparatorComponents((separator) =>
                    separator.setSpacing(SeparatorSpacingSize.Small)
                )
                .addTextDisplayComponents(history)
                .addSeparatorComponents((separator) =>
                    separator.setSpacing(SeparatorSpacingSize.Small)
                );

            await interaction.editReply({
                components: [container],
                flags: MessageFlags.IsComponentsV2,
            });
        } catch {
            await RagnarokComponent(
                interaction,
                'Error',
                'Could not fetch crypto data right now. Try another symbol or retry in a moment.'
            );
        }
    }
}
