# Changelog

## [Unreleased]

### Added
- An optional anonymous uninstall survey that opens without including checked text, API keys, or identifiers.

## [1.0.1] - 2026-12-11

### Changed
- **Clearer Local AI & Offline positioning.** Updated extension title to `Fix Grammar — Local AI & Offline Grammar Checker`, tightened short description, and refreshed store descriptions and promo tiles to highlight offline Local AI usage.

## [1.0.0] - 2026-12-09

### Added
- **Instant grammar & spelling fixes in any text box.** Automatically checks grammar and spelling while you type (or on click / `Alt+Shift+G`), highlights word-level changes, and applies fixes in one click with Undo and Copy.
- **On-device AI by default.** Uses Chrome's Proofreader API when available and falls back to Chrome/Edge's on-device Prompt API (`LanguageModel` / `window.ai.languageModel`) with automatic language detection so replies always stay in your language.
- **Optional bring-your-own API key (BYOK).** Switch to OpenAI, OpenRouter, Groq, or any custom OpenAI-compatible endpoint (including local Ollama) from the popup, with per-endpoint optional host permissions and a built-in connection test.
- **Per-site pause & auto-check controls.** Pause Fix Grammar globally or on a single website, and toggle auto-check or auto-open fix card in the popup.
