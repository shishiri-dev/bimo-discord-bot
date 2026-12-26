// Bimo - a small Discord bot for the «بيمو» server.
// Answers mentions and DMs with a short Arabic reply from the z.ai GLM API,
// and falls back to a canned reply if the key is missing or the API fails.
const http = require('node:http');
const { Client, GatewayIntentBits, Partials, Events, ChannelType } = require('discord.js');

const TOKEN = process.env.DISCORD_TOKEN;
const GUILD_ID = process.env.GUILD_ID || '1586360967774601228'; // server «بيمو»
if (!TOKEN) {
  console.error('DISCORD_TOKEN is not set');
  process.exit(1);
}

const ZAI_KEY = process.env.ZAI_API_KEY || '';
const ZAI_URL = process.env.ZAI_BASE_URL || 'https://api.z.ai/api/paas/v4/chat/completions';
const ZAI_MODELS = (process.env.ZAI_MODEL || 'glm-4.7-flash,glm-4.5-flash')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const SYSTEM = [
  'أنت Bimo، بوت سيرفر «بيمو» في ديسكورد، وتتكلم عن نفسك بصيغة المتكلم.',
  'أجب بالعربية دائماً، باختصار: من سطر إلى ثلاثة أسطر، وبدون مقدمات ولا حشو.',
  'لا تتكلم نيابة عن صاحب السيرفر، ولا تعده بشيء، ولا تتفق على أي التزام.',
  'لا تخض في وقت صاحب السيرفر أو ماله أو حساباته أو خططه الشخصية؛ وإذا احتاج السؤال قراراً منه فقل إنك ستوصل السؤال إليه.',
  'لا تطلب معلومات شخصية ولا روابط، ولا تكثر من الرموز التعبيرية.',
].join(' ');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel],
});

// Canned replies: used when there is no key, or the model call fails.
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

async function askModel(userText, authorName) {
  if (!ZAI_KEY) return null;
  for (const model of ZAI_MODELS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const res = await fetch(ZAI_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + ZAI_KEY,
          'accept-language': 'ar',
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: (authorName ? authorName + ': ' : '') + userText },
          ],
          temperature: 0.6,
          max_tokens: 400,
          stream: false,
        }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        console.error('z.ai ' + model + ' http ' + res.status);
        continue;
      }
      const data = await res.json();
      const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (typeof text === 'string' && text.trim()) return text.trim();
      console.error('z.ai ' + model + ' returned an empty answer');
    } catch (err) {
      clearTimeout(timer);
      console.error('z.ai ' + model + ' failed: ' + (err && err.message ? err.message : err));
    }
  }
  return null;
}

client.on(Events.MessageCreate, async (message) => {
  try {
    if (!message || (message.author && message.author.bot)) return;
    const isDM = message.channel && message.channel.type === ChannelType.DM;
    if (!isDM && message.guildId !== GUILD_ID) return;
    const mentioned = Boolean(client.user && message.mentions && message.mentions.has(client.user));
    if (!isDM && !mentioned) return;

    const text = (message.content || '').replace(/<@!?\d+>/g, ' ').trim();
    const authorName = (message.member && message.member.displayName) || (message.author && message.author.username) || '';
    const modelText = text ? await askModel(text, authorName) : null;
    const answer = (modelText || pick(text)).slice(0, 900);
    await message.reply({ content: answer, allowedMentions: { repliedUser: false } });
  } catch (err) {
    console.error('reply failed: ' + (err && err.message ? err.message : err));
  }
});

client.once(Events.ClientReady, (c) => {
  console.log('logged in as ' + c.user.tag);
  console.log('model path: ' + (ZAI_KEY ? ZAI_MODELS.join(',') : 'off (no ZAI_API_KEY, canned replies only)'));
});
client.on(Events.Error, (e) => console.error('client error: ' + (e && e.message ? e.message : e)));
client.login(TOKEN).catch((e) => {
  console.error('login failed: ' + (e && e.message ? e.message : e));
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
