# Bimo bot

A small Discord bot for the «بيمو» server. It answers when it is mentioned or messaged directly, with a short Arabic reply.

Replies come from the z.ai GLM chat-completions API. If `ZAI_API_KEY` is missing or the call fails, the bot falls back to a short canned reply so it never goes silent.

Environment variables:
- `DISCORD_TOKEN` (secret) - the bot token
- `ZAI_API_KEY` (secret) - the z.ai API key
- `ZAI_MODEL` (optional) - comma-separated model list to try, default `glm-4.7-flash,glm-4.5-flash`
- `ZAI_BASE_URL` (optional) - default `https://api.z.ai/api/paas/v4/chat/completions`
- `GUILD_ID` (optional) - defaults to the Bimo server
- `PORT` (optional) - HTTP port, only used if the host provides one

Run locally: `npm install && npm start`
