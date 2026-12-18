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

## Limitations
This bot does not read Instagram DMs or automatically bridge an Instagram account to Telegram. Users must copy the Instagram URL and send it to the Telegram bot. Private/login-gated posts may not be downloadable. Downloading depends on `yt-dlp` being installed on the host and Instagram allowing access.
