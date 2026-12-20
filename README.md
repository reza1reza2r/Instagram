# Instagram Telegram Downloader

Node.js + grammY polling bot. Users join `@panelreza`, then send a copied public Instagram post/reel URL. The bot attempts to download and send the media file.

## Wispbyte setup
1. Upload/extract this project.
2. Install Node dependencies with `npm install`.
3. Ensure the host has the `yt-dlp` executable installed and available in PATH. `npm install` does not install it.
4. Set environment variables in the hosting panel:
   - `BOT_TOKEN`: your Telegram bot token (keep it secret)
   - `ADMIN_ID`: `8311162750`
   - `FORCE_CHANNEL`: `@panelreza`
   - `FORCE_CHANNEL_URL`: `https://t.me/panelreza`
   - `MAX_FILE_MB`: `49`
5. Make the bot an administrator in `@panelreza` so it can check membership.
6. Start command: `npm start` (or `node index.js`).

## Admin commands
- `/admin` - management overview
- `/users` - recent user IDs
- `/block ID` - block a user
- `/unblock ID` - unblock a user
- `/broadcast message` - broadcast text

## Behavior and download speed
- After a link is sent, the bot downloads the post with `yt-dlp` and sends only the post's own media (video or photo). It does not extract or send a separate MP3 audio file, which keeps downloads fast.
- `yt-dlp` prefers a single combined MP4 format (so no separate video/audio merge is needed) and falls back to the best combined format or merged video+audio only when necessary.
- The `MAX_FILE_MB` size cap still applies to every file that is sent.

## Limitations
This bot does not read Instagram DMs or automatically bridge an Instagram account to Telegram. Users must copy the Instagram URL and send it to the Telegram bot. Private/login-gated posts may not be downloadable. Downloading depends on `yt-dlp` being installed on the host and Instagram allowing access.


## Version 1.4
- Admin panel has buttons to add required channels, view the channel list, and start a broadcast.
- Add a public channel by sending `@channelusername`; add a private channel by sending `-100CHANNELID | https://t.me/+invite`.
- The bot checks membership in the default `@panelreza` channel and all additional channels.
- Broadcast reaches users who have previously started the bot and are saved in `bot-data.json`; Telegram cannot message arbitrary users who have never opened the bot.
- The bot must be an administrator in every required channel.
- Remove an added channel with `/removechannel @channel`. The default channel remains required.


## Version 1.5 - Reply keyboard layout
- Replaced the ordinary user menu with a persistent two-column Telegram reply keyboard below the message composer, matching the supplied visual reference.
- Added user buttons for download, help, and required-channel links.
- Admin reply keyboard includes download, help, channel management, broadcast, and user statistics.
- Telegram does not let bots choose custom colors for individual reply-keyboard buttons. Button emoji and layout are customized; actual colors follow the Telegram app theme.


## Version 1.6 - Fixed persistent keyboard
This release actually replaces the user inline menu with a Telegram persistent reply keyboard. Run `/start` after deployment to make Telegram display the new keyboard. Admins see additional management, broadcast and stats buttons. Telegram controls the button colors based on the user's app theme.
