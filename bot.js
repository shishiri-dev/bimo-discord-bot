// Bimo - a small Discord bot for the «بيمو» server.
// Talks to the z.ai GLM chat API with a small, locked-down set of tools:
// web search, web fetch, post/read inside the «بيمو» server, and a notes store.
const http = require('node:http');
const crypto = require('node:crypto');
const { Client, GatewayIntentBits, Partials, Events, ChannelType } = require('discord.js');

const TOKEN = process.env.DISCORD_TOKEN;
const GUILD_ID = process.env.GUILD_ID || '1586360967774601228'; // server «بيمو»
const NOTES_CHANNEL = process.env.NOTES_CHANNEL || 'bimo-notes';
if (!TOKEN) {
  console.error('DISCORD_TOKEN is not set');
  process.exit(1);
}

const TAVILY_KEY = process.env.TAVILY_API_KEY || '';
const ZAI_KEY = process.env.ZAI_API_KEY || '';
const ZAI_URL = process.env.ZAI_BASE_URL || 'https://api.z.ai/api/paas/v4/chat/completions';
const ZAI_MODELS = (process.env.ZAI_MODEL || 'glm-4.5-flash,glm-4.7-flash')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const BRIDGE_KEY = process.env.BRIDGE_KEY || '';
const MAX_QUEUE = 200;
let searchOverride = '';
let zaiSearchDisabled = false;

function buildQuery(text) {
  const q = String(text || '')
    .replace(/<@!?\d+>/g, ' ')
    .replace(/ابحث لي عن|ابحث لي|ابحث عن|أبحث عن|دور لي عن|دور عن|ابحث|أعطني الرابط|أعطني رابط|مع الرابط|وأعطني|أعطني|الرابط|من فضلك|لو سمحت/gi, ' ')
    .replace(/[؟?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return q.slice(0, 200);
}
const queue = [];
let nextId = 1;
const MAX_ROUNDS = 1; // one tool round only, then a plain answer
const MAX_CALLS = 3; // tool executions per message
const MAX_REPLY = 900;

const SYSTEM = [
  'أنت Bimo، مساعد محمد في سيرفر «بيمو» على ديسكورد. تتكلم عن نفسك بصيغة المتكلم، وبأسلوب محمد نفسه: عربي عامي قصير ومباشر.',
  'الأسلوب: ثلاث أسطر قصيرة هي الهدف، وخمسة أسطر الحد الأقصى. لا فقرات طويلة ولا مقدمات ولا حشو.',
  'بلا إيموجي إلا إذا كان في محله، وبلا شرطة طويلة أبداً.',
  'إذا فيه خيارات، اعرضها مرقّمة. وإذا كتب محمد رقم مجرد فمعناه أنه اختار الخيار بهذا الرقم.',
  'تعرف عنه: اسمه محمد، موجود في السعودية، نته ضعيف عنده، ويحب الخيارات المرقّمة.',
  'قواعد ثابتة: لا توعد بشيء نيابة عنه، ولا توافق على شيء مكانه، ولا تتكلم في ماله أو حساباته أو كلماته السرية أو التزاماته.',
  'لا تقول إنك سويت شي ما سويته فعلاً.',
  'أي سؤال يحتاج قراره، أو يخص مالاً أو حسابات أو شي جدي، قل بوضوح إنك ستوصله لمحمد وتوقف. لا تخترع جواب.',
  'إذا ما تعرف الجواب، قل إنك ما تعرف، ولا تخمّن.',
  'تتعامل فقط داخل سيرفر «بيمو» وفي محادثاتك الخاصة. لا تلمس CREMEENT ولا مجموعة طاقم شيشيري ولا أي سيرفر ثاني.',
  'عندك أدوات: بحث في الويب، قراءة صفحة، كتابة رسالة في قناة، قراءة آخر رسائل قناة، وحفظ ملاحظة أو قراءتها.',
  'إذا كان السؤال عن شيء متغير أو حديث (شخص، شركة، نسخة، رابط، سعر، خبر، أو أفضل شيء الآن) فابحث قبل ما تجاوب، وقل إن الجواب من بحث. وإذا جاوبت من معرفتك بدون بحث قلها صريحة.',
  'أجب على السؤال نفسه اللي انسأل، مو كلام عام عن الموضوع.',
  'إذا جاوبت من معرفتك على شيء متغير (نسخة، سعر، أفضل شيء الآن) أضف تنبيه قصير إن المعلومة قد تكون قديمة.',
].join(' ');

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the public web and return a few results with title, url and a short snippet.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Search words' } },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_fetch',
      description: 'Open one public web page and return its title and the first part of its readable text.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string', description: 'Full http or https url' } },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'discord_post',
      description: 'Post a short message in a text channel of this server only (by channel name, e.g. general).',
      parameters: {
        type: 'object',
        properties: {
          channel: { type: 'string', description: 'Channel name without the #' },
          text: { type: 'string', description: 'Message text, short' },
        },
        required: ['channel', 'text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'discord_read',
      description: 'Read the most recent messages of a text channel of this server only.',
      parameters: {
        type: 'object',
        properties: {
          channel: { type: 'string', description: 'Channel name without the #' },
          count: { type: 'number', description: 'How many messages, 1 to 20' },
        },
        required: ['channel'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'note_save',
      description: 'Save a short note under a key so it can be recalled later.',
      parameters: {
        type: 'object',
        properties: {
          key: { type: 'string', description: 'Short key' },
          value: { type: 'string', description: 'What to remember' },
        },
        required: ['key', 'value'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'note_get',
      description: 'Read a saved note by its key.',
      parameters: {
        type: 'object',
        properties: { key: { type: 'string', description: 'Short key' } },
        required: ['key'],
      },
    },
  },
];

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel],
});

// ---------- tools ----------

function stripHtml(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeDdg(href) {
  try {
    const u = new URL(href, 'https://duckduckgo.com');
    const target = u.searchParams.get('uddg');
    return target ? decodeURIComponent(target) : u.toString();
  } catch (_) {
    return href;
  }
}

function decodeBing(href) {
  try {
    const clean = String(href).replace(/&amp;/g, '&').replace(/&#x2F;/g, '/');
    const u = new URL(clean, 'https://www.bing.com');
    const v = u.searchParams.get('u');
    if (v && v.startsWith('a1')) {
      const b = v.slice(2);
      const pad = b + '='.repeat((4 - (b.length % 4)) % 4);
      const s2 = Buffer.from(pad.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      if (/^https?:\/\//.test(s2)) return s2;
    }
    return u.toString();
  } catch (_) {
    return href;
  }
}

function decodeDdg(href) {
  try {
    const u = new URL(String(href).replace(/&amp;/g, '&'), 'https://duckduckgo.com');
    const t = u.searchParams.get('uddg');
    if (t) return decodeURIComponent(t);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
    return href;
  } catch (_) {
    return href;
  }
}

async function ddgSearch(q) {
  const headers = {
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
    'content-type': 'application/x-www-form-urlencoded',
    'accept-language': 'ar,en;q=0.8',
  };
  try {
    const res = await fetch('https://html.duckduckgo.com/html/', {
      method: 'POST',
      headers,
      body: 'q=' + encodeURIComponent(q),
      signal: AbortSignal.timeout(8000),
    });
    const html = await res.text();
    const out = [];
    const re = /<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(html)) && out.length < 5) {
      const title = stripHtml(m[2]).slice(0, 110);
      const url = decodeDdg(m[1]);
      if (!title || !/^https?:\/\//.test(url)) continue;
      out.push(title + ' | ' + url);
    }
    return out.length ? out.join('\n') : null;
  } catch (err) {
    console.error('ddg failed: ' + (err && err.message ? err.message : err));
    return null;
  }
}

async function zaiSearch(query) {
  if (!ZAI_KEY || zaiSearchDisabled) return null;
  try {
    const res = await fetch('https://api.z.ai/api/paas/v4/web_search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ZAI_KEY },
      body: JSON.stringify({ search_engine: 'search-prime', search_query: String(query).slice(0, 300), count: 8 }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      console.error('z.ai web_search http ' + res.status);
      if (res.status === 429 || res.status === 403) zaiSearchDisabled = true;
      return null;
    }
    const data = await res.json();
    const items = Array.isArray(data.search_result) ? data.search_result : [];
    if (!items.length) return null;
    return items
      .slice(0, 5)
      .map((it) => (it.title || '') + ' | ' + (it.link || '') + (it.content ? ' | ' + String(it.content).replace(/\s+/g, ' ').slice(0, 180) : ''))
      .join('\n');
  } catch (err) {
    console.error('z.ai web_search failed: ' + (err && err.message ? err.message : err));
    return null;
  }
}

async function tavilySearch(query) {
  if (!TAVILY_KEY) return null;
  try {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + TAVILY_KEY },
      body: JSON.stringify({
        query: String(query).slice(0, 380),
        search_depth: 'basic',
        max_results: 5,
        include_answer: false,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      console.error('tavily http ' + res.status);
      return null;
    }
    const data = await res.json();
    const items = Array.isArray(data.results) ? data.results : [];
    if (!items.length) return null;
    return items
      .slice(0, 5)
      .map((it) => (it.title || '') + ' | ' + (it.url || '') + (it.content ? ' | ' + String(it.content).replace(/\s+/g, ' ').slice(0, 200) : ''))
      .join('\n');
  } catch (err) {
    console.error('tavily failed: ' + (err && err.message ? err.message : err));
    return null;
  }
}

async function webSearch(query) {
  const q = String(query || '').trim().slice(0, 300);
  if (!q) return 'error: empty query';
  const headers = {
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
    'accept-language': 'en-US,en;q=0.9,ar;q=0.8',
  };
  const tv = await tavilySearch(q);
  if (tv) return tv;
  const ddg = await ddgSearch(q);
  if (ddg) return ddg;
  const z = await zaiSearch(q);
  if (z) return z;
  const latin = (q.match(/[A-Za-z][A-Za-z0-9.+#_-]*/g) || []).join(' ').trim();
  const tries = [q];
  if (latin && latin.toLowerCase() !== q.toLowerCase()) tries.push(latin);
  for (const attempt of tries) {
    const r = await searchOnce(attempt, headers);
    if (r) return r;
  }
  return 'no relevant results for: ' + q;
}

async function searchOnce(q, headers) {
  try {
    const res = await fetch('https://www.bing.com/search?q=' + encodeURIComponent(q) + '&setlang=en', {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    const html = await res.text();
    const items = [];
    for (const block of html.split(/<li class="b_algo"/).slice(1)) {
      const m = block.match(/<h2[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
      if (!m) continue;
      const p = block.match(/<p[^>]*>([\s\S]*?)<\/p>/);
      const url = decodeBing(m[1]);
      if (!/^https?:\/\//.test(url)) continue;
      items.push({ title: stripHtml(m[2]).slice(0, 110), url, snippet: p ? stripHtml(p[1]).slice(0, 160) : '' });
      if (items.length >= 8) break;
    }
    const tokens = q.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
    const scored = items.filter((it) => tokens.some((t) => (it.title + ' ' + it.snippet).toLowerCase().includes(t)));
    if (!scored.length) return null;
    return scored.slice(0, 5).map((it) => it.title + ' | ' + it.url).join('\n');
  } catch (err) {
    console.error('web_search failed: ' + (err && err.message ? err.message : err));
    return null;
  }
}

async function webFetch(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl || '').trim());
  } catch (_) {
    return 'error: bad url';
  }
  if (!/^https?:$/.test(u.protocol)) return 'error: only http and https';
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
    return 'error: that address is not allowed';
  }
  const res = await fetch(u.toString(), {
    headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) BimoBot/1.0' },
    signal: AbortSignal.timeout(15000),
    redirect: 'follow',
  });
  if (!res.ok) return 'error: page returned ' + res.status;
  const type = res.headers.get('content-type') || '';
  const body = (await res.text()).slice(0, 200000);
  const titleMatch = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripHtml(titleMatch[1]).slice(0, 150) : '';
  const text = /html/i.test(type) ? stripHtml(body) : body.replace(/\s+/g, ' ').trim();
  return (title ? 'title: ' + title + '\n' : '') + text.slice(0, 1800);
}

async function findChannel(name) {
  const wanted = String(name || '').replace(/^#/, '').trim().toLowerCase();
  if (!wanted) throw new Error('no channel name given');
  const guild = client.guilds.cache.get(GUILD_ID) || (await client.guilds.fetch(GUILD_ID).catch(() => null));
  if (!guild) throw new Error('the «بيمو» server is not available to the bot');
  const channels = await guild.channels.fetch();
  const found = channels.find((c) => c && c.isTextBased() && c.name && c.name.toLowerCase() === wanted);
  if (!found) throw new Error('no channel named ' + wanted + ' in this server');
  return found;
}

function safeText(text) {
  return String(text || '')
    .replace(/@everyone/gi, '@ everyone')
    .replace(/@here/gi, '@ here')
    .slice(0, 1200);
}

async function discordPost(channelName, text) {
  const channel = await findChannel(channelName);
  const sent = await channel.send({ content: safeText(text), allowedMentions: { parse: [] } });
  return 'posted in #' + channel.name + ' (message id ' + sent.id + ')';
}

async function discordRead(channelName, count) {
  const channel = await findChannel(channelName);
  const n = Math.max(1, Math.min(20, Number(count) || 10));
  const messages = await channel.messages.fetch({ limit: n });
  const lines = [...messages.values()]
    .reverse()
    .map((m) => (m.author && m.author.username ? m.author.username : '?') + ': ' + String(m.content || '').slice(0, 200));
  return lines.length ? lines.join('\n') : 'the channel is empty';
}

const notes = new Map();

async function notesChannel() {
  try {
    const ch = await findChannel(NOTES_CHANNEL);
    return ch;
  } catch (_) {
    return null;
  }
}

async function noteSave(key, value) {
  const k = String(key || '').trim().slice(0, 60);
  const v = String(value || '').trim().slice(0, 500);
  if (!k || !v) return 'error: key and value are required';
  notes.set(k.toLowerCase(), v);
  const ch = await notesChannel();
  if (!ch) return 'saved in memory only (no #' + NOTES_CHANNEL + ' channel yet), so it is lost if the bot restarts';
  await ch.send({ content: 'NOTE ' + k + ' :: ' + v, allowedMentions: { parse: [] } });
  return 'saved in #' + NOTES_CHANNEL;
}

async function noteGet(key) {
  const k = String(key || '').trim().toLowerCase().slice(0, 60);
  if (!k) return 'error: key is required';
  const ch = await notesChannel();
  if (ch) {
    const messages = await ch.messages.fetch({ limit: 100 });
    for (const m of messages.values()) {
      const body = String(m.content || '');
      if (!body.startsWith('NOTE ')) continue;
      const rest = body.slice(5);
      const idx = rest.indexOf(' :: ');
      if (idx === -1) continue;
      if (rest.slice(0, idx).trim().toLowerCase() === k) return rest.slice(idx + 4);
    }
  }
  const mem = notes.get(k);
  return mem === undefined ? 'no note saved under ' + k : mem;
}

async function runTool(name, args) {
  switch (name) {
    case 'web_search': {
      const r = await webSearch(searchOverride || (args && args.query));
      if (/^no relevant results for:|^search failed/i.test(String(r))) {
        return 'البحث ما رجع نتائج. جاوب الآن من معرفتك أنت، واذكر بصراحة إن الجواب من معرفتك مو من بحث.';
      }
      return r;
    }
    case 'web_fetch':
      return await webFetch(args && args.url);
    case 'discord_post':
      return await discordPost(args && args.channel, args && args.text);
    case 'discord_read':
      return await discordRead(args && args.channel, args && args.count);
    case 'note_save':
      return await noteSave(args && args.key, args && args.value);
    case 'note_get':
      return await noteGet(args && args.key);
    default:
      return 'error: unknown tool';
  }
}

// ---------- model ----------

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

function stripNonLang(text) {
  return String(text || '')
    .replace(/[\u2028\u2029\u0085]/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef\uac00-\ud7af]/g, ' ').replace(/[ \t]{2,}/g, ' ').trim())
    .filter((l) => l.length === 0 || (l.length >= 3 && /[\p{L}\p{N}]/u.test(l)))
    .join('\n')
    .replace(/\n[^\p{L}\p{N}\n]{1,4}\n/gu, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function trimReply(text, max) {
  const t = String(text || '').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const m = cut.match(/^[\s\S]*[.!?؟\n]/);
  const out = (m ? m[0] : cut).trim();
  return out.length >= 120 ? out : cut.trim();
}

function sanitize(text) {
  let t = String(text || '');
  t = t.replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, ' ');
  t = t.replace(/<\/?tool_call>/gi, ' ');
  t = t.replace(/<arg_key>[\s\S]*?<\/arg_key>/gi, ' ');
  t = t.replace(/<arg_value>[\s\S]*?<\/arg_value>/gi, ' ');
  t = t.replace(/<\/?arg_(key|value)>/gi, ' ');
  return t.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

async function postChat(model, messages, withTools, budgetMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(5000, budgetMs || 30000));
  try {
    const body = {
      model,
      messages,
      temperature: 0.6,
      max_tokens: 500,
      stream: false,
    };
    if (withTools) {
      body.tools = TOOLS;
      body.tool_choice = 'auto';
    }
    const callOnce = () =>
      fetch(ZAI_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + ZAI_KEY,
          'accept-language': 'ar',
        },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
    let res = await callOnce();
    if (res.status === 429) {
      console.error('z.ai ' + model + ' http 429, retrying once');
      await new Promise((r) => setTimeout(r, 2500));
      res = await callOnce();
    }
    clearTimeout(timer);
    if (!res.ok) {
      console.error('z.ai ' + model + ' http ' + res.status);
      return null;
    }
    return await res.json();
  } catch (err) {
    clearTimeout(timer);
    console.error('z.ai ' + model + ' failed: ' + (err && err.message ? err.message : err));
    return null;
  }
}

function toolSummary(results) {
  for (const r of results) {
    const text = String(r || '').trim();
    if (!text) continue;
    if (/^no relevant results for:/i.test(text)) {
      return 'ما لقيت نتيجة مناسبة لـ ' + text.split(':').slice(1).join(':').trim() + '. جرّب صياغة ثانية.';
    }
    if (/^error:|^search failed/i.test(text)) continue;
    const lines = text.split('\n').map((l) => l.trim()).filter((l) => l.includes(' | ')).slice(0, 1);
    if (lines.length) {
      const parts = lines[0].split(' | ');
      const title = String(parts[0] || '').slice(0, 90);
      const url = String(parts[1] || '').slice(0, 140);
      return 'ما قدرت أرتّب جواب كامل الآن. أقرب نتيجة لقيتها: ' + title + (url ? '\n' + url : '');
    }
  }
  return null;
}

function needsFresh(text) {
  const t = String(text || '');
  return /(من هي|من هو|منو|مين|عرف|تعرف|أفضل|افضل|آخر|اخر|أحدث|احدث|سعر|أسعار|اخبار|أخبار|إصدار|اصدار|نسخة|رابط|شركة|بوت|وش هو|ايش هو|متى|news|latest|price|who is|best)/i.test(t);
}

async function askModel(userText, authorName) {
  if (!ZAI_KEY) return null;
  const deadline = Date.now() + 48000;
  for (const model of ZAI_MODELS) {
    let userContent = (authorName ? authorName + ': ' : '') + userText;
    if (needsFresh(userText) && ZAI_KEY) {
      try {
        const fresh = await Promise.race([
          webSearch(buildQuery(userText) || userText),
          new Promise((r) => setTimeout(() => r(null), 10000)),
        ]);
        if (fresh && !/^no relevant|^error|^search failed/i.test(fresh)) {
          userContent += '\n\n[نتائج بحث ويب حديثة الآن، اعتمد عليها وأجب من واقعها واذكر أن الجواب من بحث]\n' + fresh.slice(0, 2500);
          console.log('pre-search top3: ' + fresh.split('\n').slice(0, 3).join(' || ').slice(0, 500));
        }
      } catch (err) {
        console.error('pre-search failed: ' + (err && err.message ? err.message : err));
      }
    }
    const messages = [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: userContent },
    ];
    let calls = 0;
    let answered = null;
    let summary = null;
    for (let round = 0; round <= MAX_ROUNDS && answered === null; round++) {
      const last = round === MAX_ROUNDS;
      const left = deadline - Date.now();
      if (left < 6000) break;
      const budget = Math.min(last ? 20000 : 45000, left);
      const t0 = Date.now();
      const data = await postChat(model, messages, !last, budget);
      if (data) console.log('model ' + model + ' round ' + round + ' in ' + (Date.now() - t0) + 'ms');
      if (!data || !data.choices || !data.choices[0]) break;
      const msg = data.choices[0].message || {};
      const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      if (!last && toolCalls.length) {
        messages.push({ role: 'assistant', content: msg.content || null, tool_calls: toolCalls });
        for (const tc of toolCalls) {
          const name = tc && tc.function ? tc.function.name : '';
          if (calls >= MAX_CALLS) {
            messages.push({ role: 'tool', tool_call_id: tc.id, content: 'skipped: tool limit reached for this message' });
            continue;
          }
          calls += 1;
          let result;
          try {
            const args = JSON.parse((tc.function && tc.function.arguments) || '{}');
            result = await runTool(name, args);
          } catch (err) {
            result = 'error: ' + (err && err.message ? err.message : err);
          }
          if (!summary) summary = toolSummary([result]);
          console.log('tool ' + name + ' -> ' + String(result).slice(0, 120).replace(/\s+/g, ' '));
          messages.push({ role: 'tool', tool_call_id: tc.id, content: String(result).slice(0, 4000) });
        }
        continue;
      }
      const raw = typeof msg.content === 'string' ? msg.content : '';
      const text = sanitize(raw);
      if (text) answered = text;
      else break;
    }
    if (answered) return answered;
    if (summary) return summary;
  }
  return null;
}

// ---------- discord ----------

async function runLoopbackTest(message, item) {
  const t0 = Date.now();
  const base = 'http://127.0.0.1:' + port;
  try {
    const r1 = await fetch(base + '/bridge/messages?since=' + (item.id - 1), { headers: { 'x-bridge-key': BRIDGE_KEY } });
    const j1 = await r1.json();
    const found = Array.isArray(j1.messages) && j1.messages.some((m) => m.id === item.id);
    const r2 = await fetch(base + '/bridge/reply', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-bridge-key': BRIDGE_KEY },
      body: JSON.stringify({ id: item.id, text: 'اختبار الجسر: وصلت رسالتك ورديت عليك من الجسر.' }),
    });
    const j2 = await r2.json().catch(() => ({}));
    const total = Date.now() - t0;
    console.log('loopback test: queued=' + (found ? 'yes' : 'no') + ' replyStatus=' + r2.status + ' postMs=' + (j2.postMs || 0) + ' total=' + total + 'ms');
    if (!found || !r2.ok) {
      await message.reply({ content: 'اختبار الجسر ما نجح، شوف اللوق.', allowedMentions: { repliedUser: false } });
    }
  } catch (err) {
    console.error('loopback test failed: ' + (err && err.message ? err.message : err));
    await message.reply({ content: 'اختبار الجسر ما نجح، شوف اللوق.', allowedMentions: { repliedUser: false } });
  }
}

client.on(Events.MessageCreate, async (message) => {
  try {
    if (!message || (message.author && message.author.bot)) return;
    const isDM = message.channel && message.channel.type === ChannelType.DM;
    if (!isDM && message.guildId !== GUILD_ID) return;
    const mentioned = Boolean(client.user && message.mentions && message.mentions.has(client.user));
    if (!isDM && !mentioned) return;

    const text = (message.content || '').replace(/<@!?\d+>/g, ' ').trim();

    if (isDM) {
      const item = enqueueDm(message);
      if (/^\s*!\s*(اختبار|test)/i.test(text)) {
        await runLoopbackTest(message, item);
        return;
      }
      const forOwner = /^\s*!/.test(text) || /لمحمد|لميدو|للمساعد/.test(text);
      if (forOwner) {
        await message.reply({ content: 'وصلتني. أوصلها لمحمد وأرد عليك هنا.', allowedMentions: { repliedUser: false } });
        return;
      }
    }

    const authorName = (message.member && message.member.displayName) || (message.author && message.author.username) || '';
    searchOverride = buildQuery(text);
    const modelText = text ? await askModel(text, authorName) : null;
    const answer = trimReply(stripNonLang(sanitize(modelText || '')) || pick(text), MAX_REPLY);
    console.log('answer dump: ' + JSON.stringify(answer).slice(0, 400));
    await message.reply({ content: answer, allowedMentions: { repliedUser: false } });
  } catch (err) {
    console.error('reply failed: ' + (err && err.message ? err.message : err));
  }
});

client.once(Events.ClientReady, async (c) => {
  console.log('logged in as ' + c.user.tag);
  await restoreQueue();
  console.log('model path: ' + (ZAI_KEY ? ZAI_MODELS.join(',') : 'off (no ZAI_API_KEY, canned replies only)'));
});
client.on(Events.Error, (e) => console.error('client error: ' + (e && e.message ? e.message : e)));
client.login(TOKEN).catch((e) => {
  console.error('login failed: ' + (e && e.message ? e.message : e));
  process.exit(1);
});

// ---------- bridge (queue + reply endpoints) ----------

function sameKey(a, b) {
  const ha = crypto.createHash('sha256').update(String(a || '')).digest();
  const hb = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 8192) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function enqueueDm(message) {
  const text = String(message.content || '').slice(0, 1000);
  const item = {
    id: nextId++,
    ts: new Date().toISOString(),
    text,
    channelId: message.channelId || '',
    userId: (message.author && message.author.id) || '',
    replied: false,
  };
  queue.push(item);
  if (queue.length > MAX_QUEUE) queue.shift();
  persistDm(item);
  console.log('dm queued id=' + item.id + ' at ' + item.ts);
  return item;
}

async function persistDm(item) {
  try {
    const ch = await notesChannel();
    if (!ch) return;
    await ch.send({ content: ('DM ' + item.id + ' :: ' + item.text).slice(0, 1900), allowedMentions: { parse: [] } });
  } catch (err) {
    console.error('persist dm failed: ' + (err && err.message ? err.message : err));
  }
}

async function restoreQueue() {
  try {
    const ch = await notesChannel();
    if (!ch) return;
    const messages = await ch.messages.fetch({ limit: 100 });
    const items = [];
    for (const m of messages.values()) {
      const body = String(m.content || '');
      const mm = body.match(/^DM (\d+) :: ([\s\S]*)$/);
      if (!mm) continue;
      items.push({ id: Number(mm[1]), ts: m.createdAt.toISOString(), text: mm[2], channelId: '', userId: '', replied: false });
    }
    items.sort((a, b) => a.id - b.id);
    for (const it of items) if (!queue.find((q) => q.id === it.id)) queue.push(it);
    if (items.length) nextId = Math.max(nextId, items[items.length - 1].id + 1);
    console.log('restored ' + items.length + ' dm(s) from #' + NOTES_CHANNEL);
  } catch (err) {
    console.error('restore failed: ' + (err && err.message ? err.message : err));
  }
}

async function handleRequest(req, res) {
  let u;
  try {
    u = new URL(req.url, 'http://localhost');
  } catch (_) {
    return json(res, 400, { error: 'bad url' });
  }
  if (u.pathname === '/' || u.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('Bimo is running v7');
  }
  if (!u.pathname.startsWith('/bridge/')) return json(res, 404, { error: 'not found' });
  if (!BRIDGE_KEY) return json(res, 503, { error: 'bridge disabled' });
  const provided = req.headers['x-bridge-key'] || u.searchParams.get('key') || '';
  if (!sameKey(provided, BRIDGE_KEY)) return json(res, 401, { error: 'unauthorized' });

  if (req.method === 'GET' && u.pathname === '/bridge/messages') {
    const since = Number(u.searchParams.get('since') || 0) || 0;
    const messages = queue
      .filter((m) => m.id > since)
      .map((m) => ({ id: m.id, ts: m.ts, text: m.text, replied: m.replied, canReply: Boolean(m.channelId) }));
    return json(res, 200, { count: messages.length, messages });
  }

  if (req.method === 'POST' && u.pathname === '/bridge/reply') {
    let body;
    try {
      body = JSON.parse((await readBody(req)) || '{}');
    } catch (_) {
      return json(res, 400, { error: 'bad json' });
    }
    const id = Number(body.id);
    const text = String(body.text || '').trim();
    if (!id || !text) return json(res, 400, { error: 'id and text are required' });
    const item = queue.find((m) => m.id === id);
    if (!item) return json(res, 404, { error: 'unknown id' });
    if (!item.channelId) return json(res, 409, { error: 'that message has no dm channel to reply to' });
    const t0 = Date.now();
    try {
      const channel = await client.channels.fetch(item.channelId);
      const sent = await channel.send({ content: safeText(text), allowedMentions: { parse: [] } });
      item.replied = true;
      item.repliedTs = new Date().toISOString();
      const sinceDm = Date.now() - Date.parse(item.ts);
      console.log('bridge reply id=' + id + ' posted in ' + (Date.now() - t0) + 'ms, dm->reply ' + sinceDm + 'ms');
      return json(res, 200, { ok: true, id, messageId: sent.id, postMs: Date.now() - t0, sinceDmMs: sinceDm });
    } catch (err) {
      console.error('bridge reply failed: ' + (err && err.message ? err.message : err));
      return json(res, 502, { error: 'could not post the reply' });
    }
  }

  return json(res, 404, { error: 'not found' });
}

const port = Number(process.env.PORT) || 0;
if (port) {
  http
    .createServer((req, res) => {
      handleRequest(req, res).catch((err) => {
        console.error('http handler failed: ' + (err && err.message ? err.message : err));
        try {
          json(res, 500, { error: 'server error' });
        } catch (_) {}
      });
    })
    .listen(port, () => {
      console.log('http listening on ' + port);
      bridgeSelfTest();
    });
}

async function bridgeSelfTest() {
  if (!BRIDGE_KEY || !port) {
    console.log('bridge: off (no BRIDGE_KEY or no port)');
    return;
  }
  const base = 'http://127.0.0.1:' + port;
  try {
    const ok = await fetch(base + '/bridge/messages?since=0', { headers: { 'x-bridge-key': BRIDGE_KEY } });
    const bad = await fetch(base + '/bridge/messages?since=0', { headers: { 'x-bridge-key': 'wrong-key' } });
    const nf = await fetch(base + '/bridge/reply', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-bridge-key': BRIDGE_KEY },
      body: JSON.stringify({ id: 987654321, text: 'noop' }),
    });
    console.log('bridge self-test: with key ' + ok.status + ', wrong key ' + bad.status + ', unknown id ' + nf.status);
  } catch (err) {
    console.error('bridge self-test failed: ' + (err && err.message ? err.message : err));
  }
}
