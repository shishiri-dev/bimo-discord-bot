# Bimo bot

A small Discord bot for the «بيمو» server. It answers when it is mentioned or messaged directly, with a short Arabic reply from the z.ai GLM chat API.

## Tools the model can use

Only inside the «بيمو» server and in its own DMs:
- `web_search` - search the public web, returns a few results with links
- `web_fetch` - open one public page and return its readable text
- `discord_post` - post a short message in a channel of this server
- `discord_read` - read the last messages of a channel of this server
- `note_save` / `note_get` - a small key/value notes store, kept in the `bimo-notes` channel so it survives restarts

Limits: one tool round and at most 3 tool runs per message, replies capped at 900 characters, @everyone and @here neutralised, other servers and anything about money out of reach by design. If `ZAI_API_KEY` is missing or the API fails, the bot falls back to a short canned reply.

## Bridge (DM relay)

Every DM the bot receives is queued with an id and a timestamp, and copied to the `bimo-notes` channel so the queue survives a restart. Two endpoints expose it, both requiring the shared key:

- `GET /bridge/messages?since=<id>` returns `{count, messages:[{id, ts, text, replied, canReply}]}` for messages with a higher id.
- `POST /bridge/reply` with JSON `{id, text}` posts the reply into the DM that message came from and returns `{ok, id, messageId, postMs, sinceDmMs}`.

The key goes in the `x-bridge-key` header (a `?key=` query parameter is also accepted). Without a matching key both endpoints answer 401; with no `BRIDGE_KEY` set they answer 503.

DM routing: a DM that starts with `!`, or mentions محمد or ميدو, is treated as one for the owner. The bot answers it with a short "وصلتني" acknowledgement and does not call the model, so the bridge can reply. Any other DM is answered instantly by the model. `!اختبار` makes the bot run a loopback test of both endpoints and reply with the measured time.

## Environment variables

- `DISCORD_TOKEN` (secret) - the bot token
- `ZAI_API_KEY` (secret) - the z.ai API key
- `BRIDGE_KEY` (secret) - the shared key for the bridge endpoints
- `ZAI_MODEL` (optional) - comma-separated model list to try, default `glm-4.7-flash,glm-4.5-flash`
- `ZAI_BASE_URL` (optional) - default `https://api.z.ai/api/paas/v4/chat/completions`
- `GUILD_ID` (optional) - defaults to the Bimo server
- `NOTES_CHANNEL` (optional) - channel name for notes and the DM queue, default `bimo-notes`
- `PORT` (optional) - HTTP port, set by the host

Run locally: `npm install && npm start`
