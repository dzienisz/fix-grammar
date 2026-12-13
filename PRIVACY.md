# Privacy Policy — Fix Grammar

**Last updated:** 2026-12-13

Fix Grammar is built to be private by default.

## Data collection

- **No accounts, no analytics, no tracking, no ads.** Fix Grammar does not collect, sell, or share personal data, browsing history, or usage telemetry.
- **On-device AI mode (default):** All grammar and spelling checks run locally inside your browser using built-in on-device AI. Text you type never leaves your device.
- **Optional external API mode (opt-in):** If you explicitly choose an external provider (OpenAI, OpenRouter, Groq, or a custom OpenAI-compatible URL) in the extension popup, Fix Grammar requests browser permission for that endpoint only and sends the text of the field being checked directly from your browser to that provider. Your API key is stored locally in `chrome.storage.local` (never synced and never sent to any third party other than your chosen provider).

## Uninstall survey

After uninstalling, your browser opens an optional Google Form. Answers are anonymous and covered by Google's [Privacy Policy](https://policies.google.com/privacy). The extension sends no data with the link, which contains no identifiers, checked text, or API key.

## Permissions

- `storage`: Saves your preferences (enabled state, per-site pause list, selected provider, and optional API key) locally on your device.
- `activeTab`: Reads the current tab's hostname so you can pause Fix Grammar on a specific website, and runs the `Alt+Shift+G` shortcut on the active tab.
- Optional host permissions: Requested only when you explicitly save or test an external API provider.

## Contact

Questions or issues: open an issue at https://github.com/dzienisz/fix-grammar/issues.
