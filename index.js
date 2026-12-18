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
const MAX_FILE_MB = Number(process.env.MAX_FILE_MB || 49);
const DATA_FILE = path.join(__dirname, "bot-data.json");

function loadData() {
  try {
    const saved = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    return { users: Array.isArray(saved.users) ? saved.users : [],
      blocked: Array.isArray(saved.blocked) ? saved.blocked : [],
      channels: Array.isArray(saved.channels) ? saved.channels : [] };
  } catch { return { users: [], blocked: [], channels: [] }; }
}
let data = loadData();
function saveData() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}
const adminInput = new Map();
function requiredChannels() {
  const names = data.channels.map(c => c.username).filter(Boolean);
  if (!names.includes(CHANNEL)) names.unshift(CHANNEL);
  return [...new Set(names)];
}
function adminKeyboard() {
  return new InlineKeyboard()
    .text("➕ افزودن کانال", "admin_add_channel").row()
    .text("📋 کانال‌های اجباری", "admin_channels").row()
    .text("📢 ارسال پیام همگانی", "admin_broadcast").row()
    .text("📊 آمار کاربران", "admin_stats");
}
function isAdmin(ctx) { return ctx.from?.id === ADMIN_ID; }
function rememberUser(ctx) {
  const id = ctx.from?.id;
  if (id && !data.users.includes(id)) { data.users.push(id); saveData(); }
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
  .text("➕ مدیریت کانال‌ها").text("📣 پیام همگانی").row()
  .text("📊 آمار کاربران")
  .resized()
  .persistent();
bot.command("start", async ctx => {
  rememberUser(ctx);
  if (!(await gate(ctx))) return;
  await ctx.reply("سلام! 👋\\nلینک پست یا ریلز رو بفرست؛ فایلش رو برات می‌فرستم.", {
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
bot.hears("📥 دانلود پست", async ctx => {
  if (!(await gate(ctx))) return;
  await ctx.reply("🔗 لینک عمومی پست یا ریلز اینستاگرام را بفرست.");
});
bot.hears("❔ راهنما", async ctx => {
  if (!(await gate(ctx))) return;
  await ctx.reply("✨ روش دانلود:\\n۱) در اینستاگرام Copy link را بزن.\\n۲) لینک را همین‌جا ارسال کن.\\n۳) فایل دانلودشده را در تلگرام دریافت می‌کنی.\\n\\n🔒 محتوای خصوصی ممکن است قابل دانلود نباشد.");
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
bot.hears("➕ مدیریت کانال‌ها", async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.reply("مدیریت کانال‌های عضویت اجباری:", { reply_markup: adminKeyboard() });
});
bot.hears("📣 پیام همگانی", async ctx => {
  if (!isAdmin(ctx)) return;
  adminInput.set(ctx.from.id, "broadcast");
  await ctx.reply("متن پیامی را که می‌خواهی برای کاربران ثبت‌شده ارسال شود بفرست.");
});
bot.hears("📊 آمار کاربران", async ctx => {
  if (!isAdmin(ctx)) return;
  await ctx.reply(`کاربران: ${data.users.length}\\nمسدودشده‌ها: ${data.blocked.length}\\nکانال‌های اجباری: ${requiredChannels().length}`, { reply_markup: adminMenu });
});

bot.on("message:text", async ctx => {
  rememberUser(ctx);
  const text = ctx.message.text.trim();

  if (isAdmin(ctx) && adminInput.has(ctx.from.id)) {
    const action = adminInput.get(ctx.from.id);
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
      saveData();
      await ctx.reply(`کانال ${username} اضافه شد. ربات را در آن کانال ادمین کن.`, { reply_markup: adminKeyboard() });
      return;
    }
    if (action === "broadcast") {
      let sent = 0, failed = 0;
      await ctx.reply(`ارسال پیام برای ${data.users.length} کاربر شروع شد...`);
      for (const id of data.users) {
        try { await ctx.api.sendMessage(id, text); sent++; }
        catch { failed++; }
      }
      await ctx.reply(`ارسال تمام شد.\\nموفق: ${sent}\\nناموفق: ${failed}`, { reply_markup: adminKeyboard() });
      return;
    }
  }
  if (text.startsWith("/")) return;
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
  await ctx.reply(`پنل مدیریت\\nکاربران: ${data.users.length}\\nمسدودشده‌ها: ${data.blocked.length}\\nکانال‌های اجباری: ${requiredChannels().length}`, { reply_markup: adminMenu });
});
bot.callbackQuery("admin_stats", async ctx => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx)) return;
  await ctx.reply(`کاربران: ${data.users.length}\\nمسدودشده‌ها: ${data.blocked.length}\\nکانال‌های اجباری: ${requiredChannels().length}`, { reply_markup: adminKeyboard() });
});
bot.callbackQuery("admin_add_channel", async ctx => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx)) return;
  adminInput.set(ctx.from.id, "add_channel");
  await ctx.reply("شناسه کانال را بفرست. مثال کانال عمومی: @mychannel\\nبرای کانال خصوصی: -1001234567890 | https://t.me/+InviteLink\\nربات باید در کانال ادمین باشد.");
});
bot.callbackQuery("admin_channels", async ctx => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx)) return;
  const list = requiredChannels().map(ch => `${ch}${data.channels.some(c => c.username === ch) ? "" : " (پیش‌فرض)"}`);
  await ctx.reply(`کانال‌های اجباری فعلی:\\n${list.join("\\n")}\\nحذف کانال افزوده‌شده: /removechannel @channel`, { reply_markup: adminKeyboard() });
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
  saveData();
  await ctx.reply(old === data.channels.length ? "کانال افزوده‌شده‌ای با این شناسه پیدا نشد." : `کانال ${channel} حذف شد. کانال پیش‌فرض @panelreza حذف نمی‌شود.`);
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
      { command: "admin", description: "پنل مدیریت (مدیر)" }
    ]);
    await bot.api.setChatMenuButton({ menu_button: { type: "commands" } });
    console.log("Telegram command menu configured.");
  } catch (e) {
    console.error("Could not configure Telegram menu button:", e.message);
  }
  bot.start({ onStart: info => console.log(`Bot @${info.username} started (polling)` ) });
})();
