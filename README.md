# Bimo bot

A small Discord bot for the «بيمو» server. It answers when it is mentioned or messaged directly, with a short Arabic reply from the z.ai GLM chat API.

Tools the model can use (only inside the «بيمو» server and in its own DMs):
- `web_search` - search the public web, returns a few results with links
- `web_fetch` - open one public page and return its readable text
- `discord_post` - post a short message in a channel of this server
- `discord_read` - read the last messages of a channel of this server
- `note_save` / `note_get` - a small key/value notes store, kept in the `bimo-notes` channel when it exists so it survives restarts

Limits: at most 3 model turns and 5 tool runs per message; replies capped at 900 characters; @everyone and @here are neutralised; other servers, the owner's account and anything about money are out of reach by design. If `ZAI_API_KEY` is missing or the API fails, the bot falls back to a short canned reply so it never goes silent.

Environment variables:
- `DISCORD_TOKEN` (secret) - the bot token
- `ZAI_API_KEY` (secret) - the z.ai API key
- `ZAI_MODEL` (optional) - comma-separated model list to try, default `glm-4.7-flash,glm-4.5-flash`
- `ZAI_BASE_URL` (optional) - default `https://api.z.ai/api/paas/v4/chat/completions`
- `GUILD_ID` (optional) - defaults to the Bimo server
- `NOTES_CHANNEL` (optional) - channel name for notes, default `bimo-notes`
- `PORT` (optional) - HTTP port, only used if the host provides one

Run locally: `npm install && npm start`
