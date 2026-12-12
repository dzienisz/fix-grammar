# Fix Grammar — Local AI & Offline Grammar Checker

**Instant grammar & spelling fixes in any text box with Local AI (offline, free, no account) — nothing else.**

Fix Grammar checks what you type in comments, emails, chats, and posts, immediately proposes the corrected version with a clear word diff, and lets you apply it in one click.

## Why Fix Grammar?

- **One job, zero bloat.** No tone coaching, no account wall, no upsells, no rewritten personality. Just fix grammar, spelling, and punctuation while keeping your exact meaning and language.
- **Free & private on-device AI by default.** Uses your browser's built-in AI (Chrome Proofreader API / Gemini Nano, or Edge's on-device Prompt API) — your text never leaves your computer.
- **Bring your own model (optional).** Want cloud models or a local server? Switch in the popup to **OpenAI**, **OpenRouter**, **Groq**, or any **custom OpenAI-compatible endpoint** (including Ollama on `http://localhost:11434`). Your API key stays in local extension storage and is never synced.
- **One-click Apply + Undo.** See every change highlighted before applying. Click **Apply fix** (or **Copy**), and **Undo** anytime. Works in plain `<textarea>` fields and rich-text editors (Gmail, LinkedIn, X, Slack, GitHub, Reddit).
- **Zero build step, zero dependencies.** Plain JavaScript and CSS — easy to audit and fast to load.

## Shortcut

Press `Alt+Shift+G` in any text box to run a grammar check immediately.

## Local development

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this repository folder.

### Tests & packaging

```bash
node --test
./scripts/package.sh
```

## Privacy

See [PRIVACY.md](PRIVACY.md). No accounts, no analytics, no tracking.

## License

MIT — see [LICENSE](LICENSE).
