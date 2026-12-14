# 08. Официальные технические источники

Сверять детали с выбранными версиями библиотек и минимальной версией Chrome. Ссылки — ориентир для реализации, не утверждение, что проект уже собран или протестирован.

- Chrome Extensions — Manifest V3: https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3
- Chrome Side Panel API: https://developer.chrome.com/docs/extensions/reference/api/sidePanel
- Chrome Scripting API (insertCSS, removeCSS, registerContentScripts, documentIds): https://developer.chrome.com/docs/extensions/reference/api/scripting
- Chrome Permissions API: https://developer.chrome.com/docs/extensions/reference/api/permissions
- Declare permissions: https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions
- Match patterns (host permissions, схемы): https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns
- activeTab: https://developer.chrome.com/docs/extensions/develop/concepts/activeTab
- Chrome Storage API: https://developer.chrome.com/docs/extensions/reference/api/storage
- Content scripts: https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts
- Messaging: https://developer.chrome.com/docs/extensions/develop/concepts/messaging
- Service worker lifecycle: https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
- Extension CSP: https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy
- Monaco Editor: https://github.com/microsoft/monaco-editor
- Monaco ESM integration: https://github.com/microsoft/monaco-editor/blob/main/docs/integrate-esm.md
- Monaco API typedoc: https://microsoft.github.io/monaco-editor/typedoc/
- Vite worker imports: https://vite.dev/guide/features.html#web-workers
- Playwright Chrome extension testing: https://playwright.dev/docs/chrome-extensions
- MDN CSS.escape: https://developer.mozilla.org/en-US/docs/Web/API/CSS/escape_static
- OpenAI Codex repository instructions: https://developers.openai.com/codex/guides/agents-md

Примечание: использовать документацию Chrome API применительно к Chrome 116+, даже если актуальные примеры используют более новые API. Для новых браузерных namespace в документации сохранять `chrome.*` совместимость. Не подключать код из URL в runtime.
