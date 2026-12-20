require("dotenv").config();
const { Bot, InlineKeyboard, Keyboard } = require("grammy");
const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const https = require("https");
const { pipeline } = require("stream");

const token = process.env.BOT_TOKEN;
if (!token) throw new Error("BOT_TOKEN is missing. Set it in your hosting environment.");

const bot = new Bot(token);
const ADMIN_ID = Number(process.env.ADMIN_ID || "8311162750");
const CHANNEL = process.env.FORCE_CHANNEL || "@panelreza";
const CHANNEL_URL = process.env.FORCE_CHANNEL_URL || "https://t.me/panelreza";
let MAX_FILE_MB = Number(process.env.MAX_FILE_MB || 49);
const DATA_FILE = path.join(__dirname, "bot-data.json");

function loadData() {
  try {
    const saved = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    return { users: Array.isArray(saved.users) ? saved.users : [],
      blocked: Array.isArray(saved.blocked) ? saved.blocked : [],
      channels: Array.isArray(saved.channels) ? saved.channels : [],
      admins: Array.isArray(saved.admins) ? saved.admins : [],
      songs: Array.isArray(saved.songs) ? saved.songs : [],
      downloads: Number(saved.downloads || 0),
      activity: saved.activity && typeof saved.activity === "object" ? saved.activity : {},
      logs: Array.isArray(saved.logs) ? saved.logs.slice(-200) : [],
      welcomeText: typeof saved.welcomeText === "string" ? saved.welcomeText : "✨ به ربات دانلود اینستاگرام خوش اومدی!\n\n📎 لینک عمومی پست یا ریلز رو بفرست تا فایلش رو دریافت کنی.",
      defaultChannelEnabled: saved.defaultChannelEnabled !== false };
  } catch { return { users: [], blocked: [], channels: [], admins: [], songs: [], downloads: 0, activity: {}, logs: [], welcomeText: "✨ به ربات دانلود اینستاگرام خوش اومدی!\n\n📎 لینک عمومی پست یا ریلز رو بفرست تا فایلش رو دریافت کنی.", defaultChannelEnabled: true }; }
}
let data = loadData();
function saveData() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}
const adminInput = new Map();
function requiredChannels() {
  const names = data.channels.map(c => c.username).filter(Boolean);
  if (data.defaultChannelEnabled !== false && !names.includes(CHANNEL)) names.unshift(CHANNEL);
  return [...new Set(names)];
}
function adminKeyboard() {
  const kb = new InlineKeyboard()
    .text("📊 آمار پیشرفته", "admin_stats").text("👥 مدیریت کاربران", "admin_users").row()
    .text("➕ افزودن کانال", "admin_add_channel").text("➖ حذف کانال", "admin_remove_list").row()
    .text("📋 فهرست کانال‌ها", "admin_channels").text("📢 پیام همگانی", "admin_broadcast").row()
    .text("🧾 گزارش فعالیت", "admin_logs").text("⚙️ تنظیمات", "admin_settings").row()
    .text("🎵 آهنگ‌های کانال", "admin_songs").row();
  return kb;
}
function adminKeyboardFor(ctx) {
  const kb = adminKeyboard();
  if (isOwner(ctx)) kb.text("🛡 مدیریت ادمین‌ها", "admin_manage_admins");
  return kb;
}
function channelRemoveKeyboard() {
  const channels = requiredChannels();
  const kb = new InlineKeyboard();
  channels.forEach((channel, index) => kb.text(`🗑 ${channel}`.slice(0, 60), `admin_remove:${index}`).row());
  kb.text("↩️ بازگشت به مدیریت", "admin_back");
  return kb;
}

const SONGS_PER_PAGE = 8;
function songsTargetChannels() {
  const channels = requiredChannels();
  return channels.length ? channels : [CHANNEL];
}
function songsMenuText() {
  return `🎵 آهنگ‌های کانال\n\n🎼 تعداد آهنگ‌های ذخیره‌شده: ${data.songs.length}\n\n📤 برای ارسال به کانال روی عنوان آهنگ بزن.\n🗑 با دکمه سبد، آهنگ را حذف کن.\n➕ با دکمه «آپلود آهنگ جدید» آهنگ تازه ذخیره کن.`;
}
function songsKeyboard(page = 0) {
  const kb = new InlineKeyboard().text("➕ آپلود آهنگ جدید", "admin_upload_song").row();
  const pages = Math.max(1, Math.ceil(data.songs.length / SONGS_PER_PAGE));
  const current = Math.min(Math.max(0, page), pages - 1);
  const items = data.songs.slice().reverse().slice(current * SONGS_PER_PAGE, current * SONGS_PER_PAGE + SONGS_PER_PAGE);
  for (const song of items) {
    const rawTitle = String(song.title || song.performer || `آهنگ ${song.id}`);
    const shortTitle = rawTitle.length > 30 ? rawTitle.slice(0, 30) + "…" : rawTitle;
    kb.text(`📤 ${shortTitle}`, `admin_send_song:${song.id}`).text("🗑", `admin_delete_song:${song.id}`).row();
  }
  if (pages > 1) {
    if (current > 0) kb.text("⬅️ قبلی", `admin_songs_page:${current - 1}`);
    if (current < pages - 1) kb.text("بعدی ➡️", `admin_songs_page:${current + 1}`);
    kb.row();
  }
  kb.text("↩️ بازگشت به مدیریت", "admin_back");
  return kb;
}
async function sendSongToChannel(ctx, song, channel) {
  const opts = {};
  if (song.caption) opts.caption = song.caption;
  if (song.mediaType === "audio") {
    if (song.title) opts.title = song.title;
    if (song.performer) opts.performer = song.performer;
  }
  try {
    if (song.mediaType === "audio") await ctx.api.sendAudio(channel, song.fileId, opts);
    else if (song.mediaType === "voice") await ctx.api.sendVoice(channel, song.fileId, opts);
    else await ctx.api.sendDocument(channel, song.fileId, opts);
    logEvent("song_sent", `${song.title || song.id} -> ${channel}`);
    await ctx.reply(`✅ آهنگ «${song.title || song.id}» به کانال ${channel} ارسال شد.`, {
      reply_markup: new InlineKeyboard().text("🎵 آهنگ‌های کانال", "admin_songs").row().text("↩️ بازگشت به مدیریت", "admin_back")
    });
  } catch (e) {
    console.error("Send song failed:", e.message || e);
    await ctx.reply(`❌ ارسال آهنگ به کانال ${channel} ناموفق بود.\nجزئیات: ${String(e.message || e).slice(0, 500)}\n\nمطمئن شو ربات در کانال ادمین است و شناسه کانال درست است.`, {
      reply_markup: new InlineKeyboard().text("🔄 تلاش دوباره", `admin_send_song:${song.id}`).row().text("🎵 آهنگ‌های کانال", "admin_songs")
    });
  }
}

function isOwner(ctx) { return ctx.from?.id === ADMIN_ID; }
function isAdmin(ctx) { return !!ctx.from && (isOwner(ctx) || data.admins.includes(ctx.from.id)); }
function logEvent(type, detail = "") {
  data.logs.push({ at: new Date().toISOString(), type, detail: String(detail).slice(0, 180) });
  data.logs = data.logs.slice(-200);
  saveData();
}
function rememberUser(ctx) {
  const id = ctx.from?.id;
  if (id) {
    if (!data.users.includes(id)) data.users.push(id);
    data.activity[id] = new Date().toISOString();
    saveData();
  }
}
async function joined(ctx) {
  if (isAdmin(ctx)) return true;
  try {
    for (const channel of requiredChannels()) {
      const m = await ctx.api.getChatMember(channel, ctx.from.id);
      if (!["member", "administrator", "creator"].includes(m.status)) return false;
    }
    return true;
  } catch (e) {
    console.error("Membership check failed:", e.message);
    return false;
  }
}
async function gate(ctx) {
  if (data.blocked.includes(ctx.from.id)) {
    await ctx.reply("دسترسی شما به ربات مسدود شده است.");
    return false;
  }
  if (!(await joined(ctx))) {
    const kb = new InlineKeyboard();
    for (const channel of requiredChannels()) {
      const extra = data.channels.find(c => c.username === channel);
      const url = extra?.url || (channel.startsWith("@") ? `https://t.me/${channel.slice(1)}` : CHANNEL_URL);
      kb.url(`عضویت در ${channel}`, url).row();
    }
    kb.text("بررسی عضویت", "check_join");
    await ctx.reply("برای استفاده از ربات باید عضو تمام کانال‌های زیر شوی؛ سپس بررسی عضویت را بزن.", { reply_markup: kb });
    return false;
  }
  return true;
}

// Global access lock: non-members cannot use any bot feature or send other updates.
// /start and the membership-check callback are allowed so users can join and re-check.
bot.use(async (ctx, next) => {
  if (!ctx.from || isAdmin(ctx)) return next();

  const messageText = ctx.message?.text?.trim();
  const callbackData = ctx.callbackQuery?.data;
  const isStart = messageText === "/start" || messageText?.startsWith("/start ");
  const isMembershipCheck = callbackData === "check_join";
  const isMembershipMenu = messageText === "📢 کانال عضویت";

  if (isStart || isMembershipCheck || isMembershipMenu) return next();

  if (!(await gate(ctx))) return;
  return next();
});

// Persistent keyboard shown below the message composer.
const menu = new Keyboard()
  .text("📥 دانلود پست").text("❔ راهنما").row()
  .text("📢 کانال عضویت")
  .resized()
  .persistent();

const adminMenu = new Keyboard()
  .text("📥 دانلود پست").text("❔ راهنما").row()
  .text("⚙️ پنل مدیریت").text("📣 پیام همگانی").row()
  .text("📊 آمار کاربران").text("👥 کاربران")
  .resized()
  .persistent();
bot.command("start", async ctx => {
  rememberUser(ctx);
  if (!(await gate(ctx))) return;
  await ctx.reply(data.welcomeText, {
    reply_markup: isAdmin(ctx) ? adminMenu : menu
  });
});
bot.callbackQuery("check_join", async ctx => {
  await ctx.answerCallbackQuery();
  if (data.blocked.includes(ctx.from.id)) {
    await ctx.reply("دسترسی شما به ربات مسدود شده است.");
    return;
  }
  if (await joined(ctx)) await ctx.reply("عضویت تأیید شد. حالا لینک اینستاگرام را ارسال کن.", {
    reply_markup: isAdmin(ctx) ? adminMenu : menu
  });
  else await ctx.reply("هنوز عضویت شما تأیید نشده است. اگر عضو کانال هستی، چند لحظه بعد دوباره بررسی کن.");
});


const BIN_DIR = path.join(__dirname, ".bin");
const YTDLP_PATH = path.join(BIN_DIR, "yt-dlp");

function downloadFile(url, destination, redirects = 5) {
  return new Promise((resolve, reject) => {
    https.get(url, response => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
        response.resume();
        if (redirects <= 0) return reject(new Error("Too many download redirects"));
        return resolve(downloadFile(response.headers.location, destination, redirects - 1));
      }
      if (response.statusCode !== 200) {
        response.resume();
        return reject(new Error(`yt-dlp download failed: HTTP ${response.statusCode}`));
      }
      const output = fs.createWriteStream(destination);
      pipeline(response, output, err => err ? reject(err) : resolve());
    }).on("error", reject);
  });
}

async function ensureYtDlp() {
  if (fs.existsSync(YTDLP_PATH)) {
    try {
      await new Promise((resolve, reject) =>
        execFile(YTDLP_PATH, ["--version"], (err) => err ? reject(err) : resolve())
      );
      return;
    } catch {
      fs.rmSync(YTDLP_PATH, { force: true });
    }
  }

  fs.mkdirSync(BIN_DIR, { recursive: true });
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  const asset = arch === "aarch64" ? "yt-dlp_linux_aarch64" : "yt-dlp_linux";
  const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`;
  const tempPath = `${YTDLP_PATH}.download`;
  console.log(`Downloading yt-dlp for Linux (${arch})...`);
  await downloadFile(url, tempPath);
  fs.renameSync(tempPath, YTDLP_PATH);
  fs.chmodSync(YTDLP_PATH, 0o755);
  await new Promise((resolve, reject) =>
    execFile(YTDLP_PATH, ["--version"], (err, stdout) =>
      err ? reject(err) : resolve(stdout)
    )
  );
  console.log("yt-dlp installed successfully.");
}

function runYtDlp(url, out) {
  return new Promise((resolve, reject) => {
    execFile(YTDLP_PATH, [
      "--no-playlist",
      "--no-warnings",
      "--no-progress",
      "--socket-timeout", "12",
      "--retries", "1",
      "--fragment-retries", "1",
      "--concurrent-fragments", "4",
      "--max-filesize", `${MAX_FILE_MB}M`,
      "-f", "bv*+ba/b",
      "--merge-output-format", "mp4",
      "-o", out,
      url
    ],
      { timeout: 90000, maxBuffer: 5 * 1024 * 1024 },
      (err, stdout, stderr) => err ? reject(new Error(stderr || err.message)) : resolve(stdout));
  });
}

// Extract the complete audio track from the downloaded post as an MP3 fallback.
// ffmpeg-static is preferred; the system ffmpeg executable is used if available.
function extractPostAudio(videoPath, audioPath) {
  let ffmpegPath = "ffmpeg";
  try {
    ffmpegPath = require("ffmpeg-static") || "ffmpeg";
  } catch {}
  return new Promise((resolve, reject) => {
    execFile(ffmpegPath, [
      "-y", "-i", videoPath, "-vn",
      "-codec:a", "libmp3lame", "-q:a", "4",
      "-map_metadata", "0", audioPath
    ], { timeout: 120000, maxBuffer: 5 * 1024 * 1024 },
    (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      try {
        if (!fs.existsSync(audioPath) || fs.statSync(audioPath).size < 1024) {
          return reject(new Error("فایل صوتی خالی است."));
        }
        resolve(audioPath);
      } catch (e) { reject(e); }
    });
  });
}
function statsText() {
  const active24h = Object.values(data.activity).filter(v => Date.now() - new Date(v).getTime() < 86400000).length;
  return `📊 آمار ربات\n\n👥 کل کاربران: ${data.users.length}\n🟢 فعال در ۲۴ ساعت: ${active24h}\n🚫 مسدودشده: ${data.blocked.length}\n📥 دانلودهای موفق: ${data.downloads}\n📢 کانال‌های اجباری: ${requiredChannels().length}\n📦 سقف حجم فایل: ${MAX_FILE_MB}MB`;
}
function userListKeyboard(page = 0) {
  const ids = data.users.slice().reverse().slice(page * 15, page * 15 + 15);
  const kb = new InlineKeyboard();
  for (const id of ids) kb.text(`${data.blocked.includes(id) ? "🔓" : "🚫"} ${id}`, `admin_user:${id}`).row();
  if (page > 0) kb.text("⬅️ قبلی", `admin_users_page:${page - 1}`);
  if ((page + 1) * 15 < data.users.length) kb.text("بعدی ➡️", `admin_users_page:${page + 1}`);
  kb.row().text("🔎 جست‌وجو با آیدی", "admin_user_search").text("↩️ مدیریت", "admin_back");
  return kb;
}
bot.hears("📥 دانلود پست", async ctx => {
  if (!(await gate(ctx))) return;
  await ctx.reply("🔗 لینک عمومی پست یا ریلز اینستاگرام را بفرست.");
});
bot.hears("❔ راهنما", async ctx => {
  if (!(await gate(ctx))) return;
  await ctx.reply("✨ راهنمای دانلود\n\n1️⃣ در اینستاگرام گزینه Copy link را بزن.\n2️⃣ لینک پست یا ریلز را همین‌جا بفرست.\n3️⃣ کمی صبر کن تا فایل در تلگرام ارسال شود.\n\n🔒 محتوای خصوصی یا محدودشده ممکن است قابل دریافت نباشد.");
});
bot.hears("📢 کانال عضویت", async ctx => {
  const kb = new InlineKeyboard();
  for (const channel of requiredChannels()) {
    const extra = data.channels.find(c => c.username === channel);
    const url = extra?.url || (channel.startsWith("@") ? `https://t.me/${channel.slice(1)}` : CHANNEL_URL);
    kb.url(`عضویت در ${channel}`, url).row();
  }
  kb.text("بررسی عضویت", "check_join");
  await ctx.reply("برای استفاده از ربات باید عضو کانال‌های زیر باشی:", { reply_markup: kb });
});
bot.hears("⚙️ پنل مدیریت", async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.reply("⚙️ پنل مدیریت\n\nاز دکمه‌های زیر برای مدیریت کانال‌ها و کاربران استفاده کن.", { reply_markup: adminKeyboardFor(ctx) });
});
bot.hears("📣 پیام همگانی", async ctx => {
  if (!isAdmin(ctx)) return;
  adminInput.set(ctx.from.id, "broadcast");
  await ctx.reply("متن پیامی را که می‌خواهی برای کاربران ثبت‌شده ارسال شود بفرست.");
});
bot.hears("📊 آمار کاربران", async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.reply(statsText(), { reply_markup: adminMenu });
});
bot.hears("👥 کاربران", async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.reply("👥 مدیریت کاربران", { reply_markup: userListKeyboard(0) });
});

// Admin song upload: saves Telegram file_id + metadata so the song can be sent to the channel later.
bot.on(["message:audio", "message:document", "message:voice"], async (ctx, next) => {
  if (!isAdmin(ctx) || adminInput.get(ctx.from.id) !== "upload_song") return next();
  const msg = ctx.message;
  if (msg.document && !msg.audio && !msg.voice) {
    const mime = msg.document.mime_type || "";
    const fileName = msg.document.file_name || "";
    const looksLikeAudio = mime.startsWith("audio/") || /\.(mp3|m4a|m4b|ogg|oga|opus|wav|flac|aac|wma|aiff|amr)$/i.test(fileName);
    if (!looksLikeAudio) {
      return ctx.reply("⚠️ این فایل صوتی نیست. یک فایل آهنگ (مثل mp3، m4a یا ogg) بفرست یا دکمه انصراف را بزن.", {
        reply_markup: new InlineKeyboard().text("❌ انصراف", "admin_cancel_input")
      });
    }
  }
  const media = msg.audio || msg.voice || msg.document;
  const mediaType = msg.audio ? "audio" : msg.voice ? "voice" : "document";
  let id = crypto.randomBytes(4).toString("hex");
  while (data.songs.some(s => s.id === id)) id = crypto.randomBytes(4).toString("hex");
  const song = {
    id,
    fileId: media.file_id,
    mediaType,
    title: String(msg.audio?.title || msg.audio?.file_name || msg.voice?.title || msg.document?.file_name || "").trim().slice(0, 120),
    performer: String(msg.audio?.performer || "").trim().slice(0, 80),
    caption: String(msg.caption || "").trim().slice(0, 900),
    addedAt: new Date().toISOString()
  };
  data.songs.push(song);
  saveData();
  adminInput.delete(ctx.from.id);
  logEvent("song_added", song.title || song.id);
  const typeLabel = { audio: "Audio", voice: "Voice", document: "فایل صوتی (Document)" }[song.mediaType];
  await ctx.reply(`✅ آهنگ ذخیره شد.\n\n🎵 عنوان: ${song.title || "بدون عنوان"}${song.performer ? `\n🎤 خواننده: ${song.performer}` : ""}\n📦 نوع: ${typeLabel}${song.caption ? `\n📝 کپشن: ${song.caption.slice(0, 100)}` : ""}\n\nمی‌تونی همین‌جا به کانال بفرستیش یا بعداً از «🎵 آهنگ‌های کانال» ارسالش کنی.`, {
    reply_markup: new InlineKeyboard().text("📤 ارسال به کانال", `admin_send_song:${song.id}`).row()
      .text("🎵 آهنگ‌های کانال", "admin_songs").row().text("↩️ بازگشت به مدیریت", "admin_back")
  });
});

bot.on("message", async ctx => {
  rememberUser(ctx);
  const text = (ctx.message?.text || ctx.message?.caption || "").trim();

  if (isAdmin(ctx) && adminInput.has(ctx.from.id)) {
    const action = adminInput.get(ctx.from.id);
    if (action === "upload_song") {
      if (["لغو", "cancel", "/cancel"].includes(text.toLowerCase())) {
        adminInput.delete(ctx.from.id);
        return ctx.reply("❌ آپلود آهنگ لغو شد.", { reply_markup: adminKeyboardFor(ctx) });
      }
      return ctx.reply("🎵 لطفاً خود فایل آهنگ را بفرست (Audio، فایل صوتی یا Voice). برای انصراف «لغو» را بفرست یا دکمه انصراف را بزن.");
    }
    adminInput.delete(ctx.from.id);
    if (action === "add_channel") {
      const parts = text.split("|").map(v => v.trim());
      const username = parts[0];
      const url = parts[1] || (username.startsWith("@") ? `https://t.me/${username.slice(1)}` : "");
      if (!username || (!username.startsWith("@") && !/^-100\\d+$/.test(username)) || !url) {
        await ctx.reply("اطلاعات کانال نامعتبر است. برای عمومی @channel و برای خصوصی -100... | لینک دعوت را بفرست.");
        return;
      }
      if (requiredChannels().includes(username)) {
        await ctx.reply("این کانال از قبل اجباری است.");
        return;
      }
      data.channels.push({ username, url });
      if (username === CHANNEL) data.defaultChannelEnabled = true;
      saveData();
      await ctx.reply(`✅ کانال ${username} به فهرست عضویت اجباری اضافه شد.\n\n⚠️ ربات را در کانال ادمین کن تا بررسی عضویت درست کار کند.`, { reply_markup: adminKeyboardFor(ctx) });
      return;
    }
    if (action === "broadcast") {
      await ctx.reply("در حال ارسال پیام همگانی...");
      let sent = 0, failed = 0;
      for (const id of data.users) {
        try { await ctx.api.copyMessage(id, ctx.chat.id, ctx.message.message_id); sent++; }
        catch { failed++; }
      }
      logEvent("broadcast", `sent=${sent}, failed=${failed}`);
      await ctx.reply(`✅ ارسال همگانی تمام شد\nموفق: ${sent}\nناموفق: ${failed}`, { reply_markup: adminKeyboardFor(ctx) });
      return;
    }
    if (action === "add_admin") {
      const id = Number(text);
      if (!Number.isSafeInteger(id) || id <= 0 || id === ADMIN_ID) return ctx.reply("آیدی عددی معتبر بفرست.");
      if (!data.admins.includes(id)) data.admins.push(id);
      saveData(); logEvent("admin_added", id);
      return ctx.reply(`✅ ${id} به‌عنوان ادمین اضافه شد.`, { reply_markup: adminKeyboardFor(ctx) });
    }
    if (action === "remove_admin") {
      const id = Number(text);
      data.admins = data.admins.filter(x => x !== id);
      saveData(); logEvent("admin_removed", id);
      return ctx.reply(`✅ دسترسی ادمین ${id} حذف شد.`, { reply_markup: adminKeyboardFor(ctx) });
    }
    if (action === "user_search" || action === "block_user" || action === "unblock_user") {
      const id = Number(text);
      if (!Number.isSafeInteger(id) || id <= 0) return ctx.reply("آیدی عددی معتبر بفرست.");
      if (action === "block_user") { if (!data.blocked.includes(id)) data.blocked.push(id); logEvent("user_blocked", id); }
      if (action === "unblock_user") { data.blocked = data.blocked.filter(x => x !== id); logEvent("user_unblocked", id); }
      saveData();
      return ctx.reply(`کاربر ${id}\nوضعیت: ${data.blocked.includes(id) ? "مسدود" : "مجاز"}`, { reply_markup: new InlineKeyboard().text(data.blocked.includes(id) ? "🔓 رفع مسدودی" : "🚫 مسدود کردن", `admin_user:${id}`).row().text("↩️ کاربران", "admin_users") });
    }
    if (action === "set_welcome") {
      data.welcomeText = text; saveData(); logEvent("welcome_changed");
      return ctx.reply("✅ متن شروع به‌روزرسانی شد.", { reply_markup: adminKeyboardFor(ctx) });
    }
    if (action === "set_max_file") {
      const size = Number(text);
      if (!Number.isFinite(size) || size < 1 || size > 49) return ctx.reply("عدد بین ۱ تا ۴۹ مگابایت بفرست.");
      MAX_FILE_MB = size; process.env.MAX_FILE_MB = String(size); logEvent("max_file_changed", size);
      return ctx.reply(`✅ سقف حجم فایل در این اجرا روی ${size}MB تنظیم شد. برای ماندگاری بعد از راه‌اندازی مجدد، MAX_FILE_MB را در Environment Variables هم تغییر بده.`, { reply_markup: adminKeyboardFor(ctx) });
    }
  }
  if (!text || text.startsWith("/")) return;
  if (!(await gate(ctx))) return;
  const match = text.match(/https?:\/\/(?:www\.)?instagram\.com\/[^\s]+/i);
  if (!match) {
    await ctx.reply("لطفاً لینک اینستاگرام را ارسال کن. از گزینه Copy link در اینستاگرام استفاده کن.");
    return;
  }
  const url = match[0].replace(/[),.]+$/, "");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "igbot-"));
  const out = path.join(dir, "%(id)s.%(ext)s");
  await ctx.reply("در حال دریافت فایل…");
  try {
    await runYtDlp(url, out);
    data.downloads = (data.downloads || 0) + 1; saveData(); logEvent("download", ctx.from.id);
    const files = fs.readdirSync(dir).map(f => path.join(dir, f)).filter(f => fs.statSync(f).isFile());
    if (!files.length) throw new Error("فایلی دریافت نشد.");
    const videoFiles = files.filter(file => [".mp4", ".mov", ".m4v"].includes(path.extname(file).toLowerCase()));
    const imageFiles = files.filter(file => [".jpg", ".jpeg", ".png", ".webp"].includes(path.extname(file).toLowerCase()));
    const otherFiles = files.filter(file => !videoFiles.includes(file) && !imageFiles.includes(file));

    for (const file of [...videoFiles, ...imageFiles, ...otherFiles]) {
      const size = fs.statSync(file).size;
      if (size > MAX_FILE_MB * 1024 * 1024) throw new Error("حجم فایل از محدودیت مجاز بیشتر است.");
      const input = new (require("grammy").InputFile)(fs.createReadStream(file), path.basename(file));
      const ext = path.extname(file).toLowerCase();
      if ([".jpg", ".jpeg", ".png", ".webp"].includes(ext))
        await ctx.replyWithPhoto(input);
      else if ([".mp4", ".mov", ".m4v"].includes(ext))
        await ctx.replyWithVideo(input);
      else
        await ctx.replyWithDocument(input);
    }

    // If Instagram's original full-length audio track is not separately available,
    // send the complete audio contained in the downloaded post as an MP3 file.
    for (const video of videoFiles) {
      const audioPath = path.join(dir, `${path.parse(video).name}-post-audio.mp3`);
      try {
        await extractPostAudio(video, audioPath);
        const audioSize = fs.statSync(audioPath).size;
        if (audioSize > MAX_FILE_MB * 1024 * 1024) {
          await ctx.reply("ویدیو ارسال شد، اما فایل صوتی به‌دلیل حجم زیاد قابل ارسال نیست.");
          continue;
        }
        await ctx.replyWithAudio(
          new (require("grammy").InputFile)(fs.createReadStream(audioPath), path.basename(audioPath)),
          { caption: "🎵 صدای کامل همین پست" }
        );
      } catch (audioError) {
        console.error("Audio extraction failed:", audioError.message);
        await ctx.reply("ویدیو ارسال شد، اما استخراج فایل صوتی ممکن نشد. بررسی کن ffmpeg نصب شده باشد.");
      }
    }
  } catch (e) {
    console.error(e);
    await ctx.reply("دانلود انجام نشد. ممکن است لینک خصوصی باشد یا میزبان yt-dlp را نصب نکرده باشد.\nجزئیات: " + String(e.message).slice(0, 700));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

bot.command("help", async ctx => {
  if (!(await gate(ctx))) return;
  await ctx.reply("لینک عمومی پست یا ریلز اینستاگرام را از گزینه Copy link بگیر و همین‌جا بفرست. محتوای خصوصی ممکن است قابل دانلود نباشد.");
});

bot.command("admin", async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.reply(`پنل مدیریت\nکاربران: ${data.users.length}\nمسدودشده‌ها: ${data.blocked.length}\nکانال‌های اجباری: ${requiredChannels().length}`, { reply_markup: adminMenu });
});
bot.callbackQuery("admin_stats", async ctx => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx)) return;
  await ctx.reply(statsText(), { reply_markup: adminKeyboardFor(ctx) });
});
bot.callbackQuery("admin_add_channel", async ctx => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx)) return;
  adminInput.set(ctx.from.id, "add_channel");
  await ctx.reply("شناسه کانال را بفرست. مثال کانال عمومی: @mychannel\nبرای کانال خصوصی: -1001234567890 | https://t.me/+InviteLink\nربات باید در کانال ادمین باشد.");
});
bot.callbackQuery("admin_channels", async ctx => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx)) return;
  const list = requiredChannels().map((ch, i) => `${i + 1}. ${ch}${ch === CHANNEL ? " • پیش‌فرض" : ""}`);
  await ctx.reply(`📋 کانال‌های عضویت اجباری\n\n${list.length ? list.join("\n") : "هیچ کانالی اجباری نیست."}`, { reply_markup: adminKeyboardFor(ctx) });
});
bot.callbackQuery("admin_remove_list", async ctx => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx)) return;
  if (!requiredChannels().length) return ctx.reply("ℹ️ کانال اجباری برای حذف وجود ندارد.", { reply_markup: adminKeyboardFor(ctx) });
  await ctx.reply("🗑 برای حذف، روی کانال موردنظر بزن:", { reply_markup: channelRemoveKeyboard() });
});
bot.callbackQuery(/^admin_remove:(\d+)$/, async ctx => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx)) return;
  const channel = requiredChannels()[Number(ctx.match[1])];
  if (!channel) return ctx.reply("این کانال در فهرست نیست؛ دوباره فهرست را باز کن.", { reply_markup: adminKeyboardFor(ctx) });
  data.channels = data.channels.filter(c => c.username !== channel);
  if (channel === CHANNEL) data.defaultChannelEnabled = false;
  saveData();
  await ctx.reply(`✅ کانال ${channel} از عضویت اجباری حذف شد.`, { reply_markup: adminKeyboardFor(ctx) });
});
bot.callbackQuery("admin_users", async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  await ctx.reply("👥 مدیریت کاربران (برای تغییر وضعیت روی آیدی بزن)", { reply_markup: userListKeyboard(0) });
});
bot.callbackQuery(/^admin_users_page:(\d+)$/, async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  await ctx.reply("👥 فهرست کاربران", { reply_markup: userListKeyboard(Number(ctx.match[1])) });
});
bot.callbackQuery(/^admin_user:(\d+)$/, async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  const id = Number(ctx.match[1]);
  await ctx.reply(`کاربر: ${id}\nوضعیت: ${data.blocked.includes(id) ? "مسدود" : "مجاز"}\nآخرین فعالیت: ${data.activity[id] || "ثبت نشده"}`, { reply_markup: new InlineKeyboard().text(data.blocked.includes(id) ? "🔓 رفع مسدودی" : "🚫 مسدود کردن", data.blocked.includes(id) ? `admin_unblock:${id}` : `admin_block:${id}`).row().text("↩️ کاربران", "admin_users") });
});
bot.callbackQuery(/^admin_block:(\d+)$/, async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  const id = Number(ctx.match[1]); if (!data.blocked.includes(id)) data.blocked.push(id);
  saveData(); logEvent("user_blocked", id); await ctx.reply(`🚫 کاربر ${id} مسدود شد.`, { reply_markup: userListKeyboard(0) });
});
bot.callbackQuery(/^admin_unblock:(\d+)$/, async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  const id = Number(ctx.match[1]); data.blocked = data.blocked.filter(x => x !== id);
  saveData(); logEvent("user_unblocked", id); await ctx.reply(`🔓 مسدودی ${id} برداشته شد.`, { reply_markup: userListKeyboard(0) });
});
bot.callbackQuery("admin_user_search", async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  adminInput.set(ctx.from.id, "user_search"); await ctx.reply("آیدی عددی کاربر را بفرست.");
});
bot.callbackQuery("admin_logs", async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  const lines = data.logs.slice(-20).reverse().map(x => `${x.at} | ${x.type} | ${x.detail}`);
  await ctx.reply(`🧾 آخرین فعالیت‌ها\n\n${lines.length ? lines.join("\n") : "هنوز گزارشی ثبت نشده."}`, { reply_markup: adminKeyboardFor(ctx) });
});
bot.callbackQuery("admin_settings", async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  await ctx.reply(`⚙️ تنظیمات\nسقف فعلی فایل: ${MAX_FILE_MB}MB\n\nاز گزینه‌ها استفاده کن:`, { reply_markup: new InlineKeyboard().text("✏️ تغییر متن شروع", "admin_set_welcome").row().text("📦 تغییر سقف حجم فایل", "admin_set_max_file").row().text("↩️ بازگشت", "admin_back") });
});
bot.callbackQuery("admin_set_welcome", async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  adminInput.set(ctx.from.id, "set_welcome"); await ctx.reply("متن جدید پیام /start را بفرست.");
});
bot.callbackQuery("admin_set_max_file", async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  adminInput.set(ctx.from.id, "set_max_file"); await ctx.reply("سقف حجم جدید را به مگابایت بفرست (۱ تا ۴۹). توجه: محدودیت تلگرام و هاست هم مؤثر است.");
});
bot.callbackQuery("admin_manage_admins", async ctx => {
  await ctx.answerCallbackQuery(); if (!isOwner(ctx)) return;
  const list = data.admins.length ? data.admins.join("\n") : "ادمین فرعی ثبت نشده.";
  await ctx.reply(`🛡 مدیریت ادمین‌ها\n\n${list}\n\nادمین فرعی دسترسی مدیریتی دارد؛ فقط ادمین اصلی می‌تواند ادمین اضافه یا حذف کند.`, { reply_markup: new InlineKeyboard().text("➕ افزودن ادمین", "admin_add_admin").text("➖ حذف ادمین", "admin_remove_admin").row().text("↩️ بازگشت", "admin_back") });
});
bot.callbackQuery("admin_add_admin", async ctx => {
  await ctx.answerCallbackQuery(); if (!isOwner(ctx)) return;
  adminInput.set(ctx.from.id, "add_admin"); await ctx.reply("آیدی عددی تلگرام فرد را بفرست.");
});
bot.callbackQuery("admin_remove_admin", async ctx => {
  await ctx.answerCallbackQuery(); if (!isOwner(ctx)) return;
  adminInput.set(ctx.from.id, "remove_admin"); await ctx.reply("آیدی عددی ادمینی را که باید حذف شود بفرست.");
});
bot.callbackQuery("admin_songs", async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  await ctx.reply(songsMenuText(), { reply_markup: songsKeyboard(0) });
});
bot.callbackQuery(/^admin_songs_page:(\d+)$/, async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  await ctx.reply(songsMenuText(), { reply_markup: songsKeyboard(Number(ctx.match[1])) });
});
bot.callbackQuery("admin_upload_song", async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  adminInput.set(ctx.from.id, "upload_song");
  await ctx.reply("🎵 فایل آهنگ را بفرست.\n\nآهنگ را می‌تونی به‌صورت Audio (با عنوان و نام خواننده)، فایل صوتی (Document) یا Voice بفرستی. کپشنی که روی آهنگ می‌نویسی همراه ارسال به کانال فرستاده می‌شود.\n\nبرای انصراف دکمه زیر را بزن یا «لغو» بفرست.", {
    reply_markup: new InlineKeyboard().text("❌ انصراف", "admin_cancel_input")
  });
});
bot.callbackQuery("admin_cancel_input", async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  adminInput.delete(ctx.from.id);
  await ctx.reply("❌ آپلود آهنگ لغو شد.", { reply_markup: adminKeyboardFor(ctx) });
});
bot.callbackQuery(/^admin_delete_song:([a-f0-9]+)$/, async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  const song = data.songs.find(s => s.id === ctx.match[1]);
  if (!song) return ctx.reply("این آهنگ از قبل حذف شده است.", { reply_markup: songsKeyboard(0) });
  data.songs = data.songs.filter(s => s.id !== song.id);
  saveData(); logEvent("song_deleted", song.title || song.id);
  await ctx.reply(`🗑 آهنگ «${song.title || song.id}» حذف شد.\n\n${songsMenuText()}`, { reply_markup: songsKeyboard(0) });
});
bot.callbackQuery(/^admin_send_song:([a-f0-9]+)$/, async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  const song = data.songs.find(s => s.id === ctx.match[1]);
  if (!song) return ctx.reply("این آهنگ پیدا نشد؛ شاید حذف شده باشد.", { reply_markup: songsKeyboard(0) });
  const targets = songsTargetChannels();
  if (targets.length > 1) {
    const kb = new InlineKeyboard();
    for (let i = 0; i < targets.length; i++) kb.text(`📤 ارسال به ${targets[i]}`.slice(0, 60), `admin_send_song_ch:${song.id}:${i}`).row();
    kb.text("🎵 آهنگ‌های کانال", "admin_songs").row().text("↩️ بازگشت به مدیریت", "admin_back");
    return ctx.reply(`کانال مقصد برای آهنگ «${song.title || song.id}» را انتخاب کن:`, { reply_markup: kb });
  }
  await sendSongToChannel(ctx, song, targets[0]);
});
bot.callbackQuery(/^admin_send_song_ch:([a-f0-9]+):(\d+)$/, async ctx => {
  await ctx.answerCallbackQuery(); if (!isAdmin(ctx)) return;
  const song = data.songs.find(s => s.id === ctx.match[1]);
  if (!song) return ctx.reply("این آهنگ پیدا نشد؛ شاید حذف شده باشد.", { reply_markup: songsKeyboard(0) });
  const channel = songsTargetChannels()[Number(ctx.match[2])];
  if (!channel) return ctx.reply("کانال انتخاب‌شده پیدا نشد؛ دوباره از «آهنگ‌های کانال» تلاش کن.", { reply_markup: songsKeyboard(0) });
  await sendSongToChannel(ctx, song, channel);
});
bot.callbackQuery("admin_back", async ctx => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx)) return;
  await ctx.reply("⚙️ پنل مدیریت", { reply_markup: adminKeyboardFor(ctx) });
});
bot.callbackQuery("admin_broadcast", async ctx => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx)) return;
  adminInput.set(ctx.from.id, "broadcast");
  await ctx.reply("متن پیامی را که می‌خواهی برای تمام کاربران ثبت‌شده ارسال شود بفرست.");
});
bot.command("removechannel", async ctx => {
  if (!isAdmin(ctx)) return;
  const channel = String(ctx.match || "").trim();
  if (!channel) return ctx.reply("استفاده: /removechannel @channel");
  const old = data.channels.length;
  data.channels = data.channels.filter(c => c.username !== channel);
  if (channel === CHANNEL) data.defaultChannelEnabled = false;
  saveData();
  await ctx.reply(old === data.channels.length && channel !== CHANNEL ? "کانال اجباری با این شناسه پیدا نشد." : `کانال ${channel} از عضویت اجباری حذف شد.`, { reply_markup: adminKeyboardFor(ctx) });
});

bot.command("users", async ctx => {
  if (!isAdmin(ctx)) return;
  const list = data.users.slice(-100);
  await ctx.reply(list.length ? list.join("\n") : "هنوز کاربری ثبت نشده است.");
});
bot.command("block", async ctx => {
  if (!isAdmin(ctx)) return;
  const id = Number(ctx.match);
  if (!Number.isSafeInteger(id)) return ctx.reply("استفاده: /block 123456789");
  if (!data.blocked.includes(id)) data.blocked.push(id);
  saveData();
  await ctx.reply(`کاربر ${id} مسدود شد.`);
});
bot.command("unblock", async ctx => {
  if (!isAdmin(ctx)) return;
  const id = Number(ctx.match);
  if (!Number.isSafeInteger(id)) return ctx.reply("استفاده: /unblock 123456789");
  data.blocked = data.blocked.filter(x => x !== id);
  saveData();
  await ctx.reply(`مسدودی ${id} برداشته شد.`);
});
bot.command("broadcast", async ctx => {
  if (!isAdmin(ctx)) return;
  const msg = ctx.match;
  if (!msg) return ctx.reply("استفاده: /broadcast متن پیام");
  let sent = 0;
  for (const id of data.users) {
    try { await ctx.api.sendMessage(id, msg); sent++; } catch {}
  }
  await ctx.reply(`پیام برای ${sent} کاربر ارسال شد.`);
});

bot.catch(err => console.error("Bot error:", err));
(async () => {
  try {
    await ensureYtDlp();
  } catch (e) {
    console.error("Automatic yt-dlp installation failed:", e.message);
    console.error("The bot will start, but Instagram downloads will not work until yt-dlp is available.");
  }
  try {
    await bot.api.setMyCommands([
      { command: "start", description: "شروع ربات" },
      { command: "help", description: "راهنمای دانلود" },
      { command: "admin", description: "پنل مدیریت (مدیر)" },
      { command: "users", description: "فهرست کاربران (مدیر)" },
      { command: "block", description: "مسدودسازی کاربر (مدیر)" },
      { command: "unblock", description: "رفع مسدودی (مدیر)" }
    ]);
    await bot.api.setChatMenuButton({ menu_button: { type: "commands" } });
    console.log("Telegram command menu configured.");
  } catch (e) {
    console.error("Could not configure Telegram menu button:", e.message);
  }
  bot.start({ onStart: info => console.log(`Bot @${info.username} started (polling)` ) });
})();
