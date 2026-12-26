// Bimo - a small Discord bot for the «بيمو» server.
// It answers when it is mentioned (or in a DM), stays connected, and does nothing else.
const http = require('node:http');
const { Client, GatewayIntentBits, Partials, Events, ChannelType } = require('discord.js');

const TOKEN = process.env.DISCORD_TOKEN;
const GUILD_ID = process.env.GUILD_ID || '1586360967774601228'; // server «بيمو»
if (!TOKEN) {
  console.error('DISCORD_TOKEN is not set');
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel],
});

function pick(text) {
  const t = (text || '').toLowerCase();
  const has = (...words) => words.some((w) => t.includes(w));

  if (has('من انت', 'من أنت', 'منو انت', 'منو', 'who are you', 'who r u', 'اسمك', 'وش اسمك', 'ايش اسمك', 'what is your name')) {
    return 'أنا Bimo، بوت سيرفر «بيمو». أرد عليك هنا وأساعدك في أي شي بسيط.';
  }
  if (has('السلام عليكم', 'سلام عليكم', 'سلام', 'هلا', 'مرحبا', 'أهلا', 'اهلا', 'هاي', 'hello', 'hey', 'hi ')) {
    return 'هلا! أنا Bimo 🤖 وش تحتاج؟';
  }
  if (has('شكرا', 'شكراً', 'مشكور', 'يعطيك العافية', 'thanks', 'thank you')) {
    return 'العفو 🙌';
  }
  if (has('كيف حالك', 'شلونك', 'كيفك', 'how are you')) {
    return 'بخير وشغّال ومتابع. أنت كيف حالك؟';
  }
  if (has('مساعدة', 'ساعدني', 'help')) {
    return 'أقدر أرد على الأسئلة البسيطة وأرحّب بالأعضاء. اكتب سؤالك وأرد عليك.';
  }
  return 'أنا Bimo، بوت السيرفر. سؤالك وصلني — اسألني بشكل مباشر وأرد عليك.';
}

client.on(Events.MessageCreate, async (message) => {
  try {
    if (!message || message.author?.bot) return;
    const isDM = message.channel?.type === ChannelType.DM;
    if (!isDM && message.guildId !== GUILD_ID) return;
    const mentioned = Boolean(client.user && message.mentions?.has(client.user));
    if (!isDM && !mentioned) return;
    const text = (message.content || '').replace(/<@!?\d+>/g, ' ').trim();
    await message.reply({ content: pick(text), allowedMentions: { repliedUser: false } });
  } catch (err) {
    console.error('reply failed:', err?.message || err);
  }
});

client.once(Events.ClientReady, (c) => console.log('logged in as ' + c.user.tag));
client.on(Events.Error, (e) => console.error('client error:', e?.message || e));
client.login(TOKEN).catch((e) => {
  console.error('login failed:', e?.message || e);
  process.exit(1);
});

// Optional tiny HTTP server, only if the host gives us a PORT to listen on.
const port = Number(process.env.PORT) || 0;
if (port) {
  http
    .createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Bimo is running');
    })
    .listen(port, () => console.log('http listening on ' + port));
}
