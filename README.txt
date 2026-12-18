Instagram Telegram Bot v1.9

Install:
  npm install
Start:
  npm start

Environment variables:
  BOT_TOKEN       Telegram bot token
  ADMIN_ID        Admin Telegram numeric ID (default 8311162750)
  FORCE_CHANNEL  Default required channel (default @panelreza)
  FORCE_CHANNEL_URL
  MAX_FILE_MB     Maximum media size in MB (default 49)

Audio behavior:
- The bot downloads and sends the Instagram post/reel.
- It then extracts the complete audio track present in that downloaded post and sends it as MP3.
- This is the post's own audio track, not a separately fetched full-length Instagram music catalog track.
- ffmpeg-static is installed through npm and is used for MP3 extraction. If package installation is restricted, a working ffmpeg binary must be available on PATH.

The bot retains the membership gate, multi-channel admin management, broadcast and yt-dlp auto-install logic from the supplied index.js.
