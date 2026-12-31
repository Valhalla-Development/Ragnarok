<div align="center">

# ⚔️ Ragnarok: Multi-Purpose Discord Bot 🚀

  <p>
    <a href="https://discord.gg/Q3ZhdRJ"><img src="https://img.shields.io/discord/495602800802398212.svg?colorB=5865F2&logo=discord&logoColor=white&style=for-the-badge" alt="Discord"></a>
    <a href="https://github.com/Valhalla-Development/Ragnarok/stargazers"><img src="https://img.shields.io/github/stars/Valhalla-Development/Ragnarok.svg?style=for-the-badge&color=yellow" alt="Stars"></a>
    <a href="https://github.com/Valhalla-Development/Ragnarok/network/members"><img src="https://img.shields.io/github/forks/Valhalla-Development/Ragnarok.svg?style=for-the-badge&color=orange" alt="Forks"></a>
    <a href="https://github.com/Valhalla-Development/Ragnarok/issues"><img src="https://img.shields.io/github/issues/Valhalla-Development/Ragnarok.svg?style=for-the-badge&color=red" alt="Issues"></a>
    <a href="https://github.com/Valhalla-Development/Ragnarok/blob/main/LICENSE"><img src="https://img.shields.io/github/license/Valhalla-Development/Ragnarok.svg?style=for-the-badge&color=blue" alt="License"></a>
    <br>
    <a href="https://github.com/Valhalla-Development/Ragnarok"><img src="https://img.shields.io/badge/Open%20Source-GitHub-181717?style=for-the-badge&logo=github&logoColor=white" alt="GitHub"></a>
    <a href="#"><img src="https://img.shields.io/badge/Powered%20by-discord.js-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Powered by discord.js"></a>
    <a href="#"><img src="https://img.shields.io/badge/Made%20with-TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="Made with TypeScript"></a>
  </p>

  <p><em>AI, economy, moderation, fun, and utility features in one modern Discord bot.</em></p>
</div>

---
## 🌟 Welcome to Ragnarok!

Ragnarok is a multi-purpose Discord bot built with [discordx](https://discord-x.js.org/) and [discord.js v14](https://discord.js.org/). It includes AI chat with persistent history, economy systems, moderation tools, fun commands, and server utilities.

## 🎮 Features That Power Ragnarok

<table>
  <tr>
    <td width="50%">
      <h3>🤖 OpenRouter AI Chat</h3>
      <p>Ask a question with <code>/ask</code>, mention Ragnarok or reply to a chat. Choose a preferred persona and check your quota in <code>/queries</code>.</p>
    </td>
    <td width="50%">
      <h3>⚙️ AI Control Panel</h3>
      <p>Use the AI section of <code>/config</code> to control channel access, choose the server persona or clear server history.</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <h3>💰 Economy + Progression</h3>
      <p>Server economy systems, XP/levels, and interactive component-driven command flows.</p>
    </td>
    <td width="50%">
      <h3>🗄️ MongoDB Persistence</h3>
      <p>Mongoose-backed persistence for bot data, configs, AI usage, and history.</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <h3>🎨 Components V2 UI</h3>
      <p>Modern Discord Components V2 containers for cleaner, richer in-app interfaces.</p>
    </td>
    <td width="50%">
      <h3>🛡️ Moderation + Utility</h3>
      <p>Practical moderation, server configuration, and utility tools for day-to-day management.</p>
    </td>
  </tr>
</table>

## Using Ragnarok

- **Discover commands.** Open `/help` to share the Command Center in the channel. Only you can switch categories on your menu. Use `/help search:purge` for a private guide with required and optional arguments. Both views filter commands by your permissions.
- **Ask privately.** Use `/ask query:How do tides work? private:true` for a reply only you can see. Ragnarok skips reading and saving conversation history for that request. OpenRouter still processes it and normal quota rules apply. Changing your persona or resetting history in `/queries` clears your saved conversations across servers.
- **Find your rank.** Use `/leader mine:true` for server XP. For wealth, open `/economy`, choose **Leaderboard**, then **Find Me**. **Refresh** updates rewards and crop timers. Open a new panel after 15 minutes of inactivity.
- **Manage your birthday.** Use `/birthday-set date:12/31` with just the month and day. Servers with birthdays enabled can display and announce it. Older entries still work and keep their original date until you replace or delete it. Use `/birthday-delete` to remove it everywhere. When `/birthdays` shows a partial list, use `/birthday` to check a specific member.

### Word games

Open a server text channel where you and Ragnarok can send messages. Use `/help search:wordquiz` or choose a theme from autocomplete.

| Try this | How to play |
| --- | --- |
| `/wordsearch theme:nature count:5` | Work together for five minutes. Tap **Answer** and enter a word or its end cells, such as `A2-D5`. Words run in eight directions. Either order counts. The first person to find each word earns a point. |
| `/wordquiz theme:science rounds:3` | Choose one of four buttons within 25 seconds. Each player gets one guess per clue. The first correct guess earns a point. Ties share the win. |
| `/scramble theme:travel difficulty:medium seed:campfire` | Race to solve a word in three minutes. **Shuffle** shows a different arrangement privately. **Answer** opens a private form. A win or timeout reveals the word. Replaying replaces the result with the puzzle. |
| `/daily` | Play the same five alternating scrambles and quiz questions as everyone in your server, privately. Each clue allows one guess. Pass for zero points, or pause and run the command again to resume. |
| `/daily standings:true` | Check the top ten completed scores in this server. Earlier finishes break ties. Everyone gets a new challenge at midnight UTC. |
| `/hangman length:5` | Use the game thread to guess one letter or the whole word. You have 30 seconds per turn. Type `!stop` to end early. |
| `/wotd` | See the daily word, definition and next UTC reset privately. |
| `/dictionary word:part-time` | Look up a headword privately. For a list, try `/dictionary pattern:____ letters:teaf`, combine filters with `prefix`, or browse with no options. Pick a result to open its definition. |

Word Search, Word Quiz and Scramble each allow one active board per channel. Anyone with permission to send messages can join. Only the host can cancel or replay a board. **Replay** starts a fresh match with the same puzzle for up to ten minutes after the game ends. These boards and replay controls expire on restart.

For a repeatable draw, choose the same theme, difficulty, count and seed. A seed is a public game code of 1 to 48 letters, digits, hyphens or underscores. Avoid using sensitive data. Easy words have 3 to 5 letters, medium 6 to 7 and hard 8 to 10. Leave difficulty blank to mix lengths. Word Search and Word Quiz accept 1 to 5 clues and default to 5.

Daily progress survives restarts. Ragnarok stores a server-specific seed and each participant's ID, progress, score and finish time in MongoDB. These records expire at the next UTC midnight and MongoDB removes them during its periodic cleanup. Submitted guesses and answer keys are never saved in those records.

### For moderators

- `/purge amount:50 user:@member` scans the latest 50 messages and deletes eligible matches. Omit the user to include everyone. Pinned messages and messages at least 14 days old are skipped.
- `/nuke` asks for confirmation before replacing a channel. In `/ban`, choose **Keep Messages** to retain the user's history. The default removes the previous hour.
- Use a dedicated channel for the honeypot in `/config`. Arming requires **Manage Server** and **Ban Members**. If the warning is removed or no longer matches the action, enforcement pauses. Select the channel again and confirm to restore the warning.

## 🚀 Requirements

- [Bun v1.4.0](https://bun.sh/) - Tested runtime, also pinned in CI
- [Discord Bot Application](https://discord.com/developers/applications) with bot token
- MongoDB for profiles, server settings and history
- Optional external service keys (OpenRouter, Valhalla)

## 🛠️ Setup Guide

1. Clone the repository:

   ```bash
   git clone https://github.com/Valhalla-Development/Ragnarok.git
   ```

2. Extract and move the files to your desired location.

3. Install Bun:
   - Mac/Linux:
     ```bash
     curl -fsSL https://bun.sh/install | bash
     ```
   - Windows:
     ```powershell
     powershell -c "irm bun.sh/install.ps1 | iex"
     ```

4. Navigate to your project folder:
    ```bash
    cd /path/to/your/extracted/source
    ```

5. Copy `.env_example` to `.env` and configure your settings:
   - **Required:** `BOT_TOKEN` and `MONGO_URI` (a `mongodb://` or `mongodb+srv://` URI)
   - Bank transfers (`/give`) and heists (`/rob` and the economy panel) use transactions and require a MongoDB replica set or sharded cluster. A single-node replica set is sufficient for local development.
   - Set `VALHALLA_API_KEY` on the server to enable word games. `VALHALLA_API_URI` defaults to `https://api.valhalladev.org/v1`. Use HTTPS or a loopback HTTP address for local testing. Credentials are sent in the bearer header.
   - The themed games, daily challenge and dictionary need [Valhalla v1.3.0](https://github.com/Valhalla-Development/API/releases/tag/v1.3.0). On older servers, use plain `/scramble` and `/hangman`. Word of the Day can fall back to Merriam-Webster, including when no Valhalla key is configured. Busy services may ask you to wait before trying again.
   - [Bot Token Guide](https://github.com/reactiflux/discord-irc/wiki/Creating-a-discord-bot-&-getting-a-token)
   - [Channel ID Guide](https://support.discordapp.com/hc/en-us/articles/206346498-Where-can-I-find-my-User-Server-Message-ID-)

6. Install dependencies:
    ```bash
    bun install --frozen-lockfile
    ```

7. Start the bot:
    ```bash
    bun run start
    ```

Ultracite is pinned to `7.8.0` to avoid the unpatched Braces dependency introduced by newer tooling. Review GHSA-vfj7-8cjw-p6xm and the dependency tree before upgrading it.

## 🤝 Contributing

We welcome contributions to improve Ragnarok! If you'd like to contribute:

1. Fork the repository
2. Create a new branch for your feature or bug fix:
   ```bash
   git checkout -b feature/your-feature-name
   ```
3. Make your changes and commit them with a clear, descriptive message:
   ```bash
   git commit -m '✨ (economy): add a personal rank shortcut'
   ```
4. Push your changes to your fork:
   ```bash
   git push origin feature/your-feature-name
   ```
5. Open a Pull Request against the main repository's `main` branch

Please ensure your code follows the existing patterns and include clear descriptions in your Pull Request. Run `bun run lint` and `bun run test` before submitting changes. Focus on performance and user experience improvements.

## 📜 License

This project is licensed under the GPL-3.0 License - see the LICENSE file for details. (It's mostly "Share the love, and keep it open!")

## 🙏 Acknowledgements

- [discord.js](https://discord.js.org/) for the powerful Discord API wrapper
- [discordx](https://discord-x.js.org/) for the decorator-based command framework
- [Bun](https://bun.sh/) for the blazing fast JavaScript runtime
- [MongoDB](https://www.mongodb.com/) for persistence
- [OpenRouter](https://openrouter.ai/) for AI model routing

## 📬 Support & Community

Got questions or need help? Join our [Discord server](https://discord.gg/Q3ZhdRJ) for support and to connect with other Ragnarok users!

---

<div align="center">

💻 Crafted with ❤️ by [Valhalla-Development](https://github.com/Valhalla-Development)
Built on the [ValkyrieCore](https://github.com/Valhalla-Development/ValkyrieCore) Discord bot template.

[🐛 Spotted an issue?](https://github.com/Valhalla-Development/Ragnarok/issues/new?assignees=&labels=bug&projects=&template=bug_report.yml&title=%5BBUG%5D+Short+Description) | [💡 Got an idea?](https://github.com/Valhalla-Development/Ragnarok/issues/new?assignees=&labels=enhancement&projects=&template=feature_request.yml&title=%5BFeature%5D+Short+Description) | [🤔 Need help?](https://discord.gg/Q3ZhdRJ)

<a href="#top">🔝 Back to Top</a>
</div>