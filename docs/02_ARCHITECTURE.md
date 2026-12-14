# 02. Архитектура и структура проекта

## Стек и сборка
TypeScript strict, Vite для side panel (HTML entry), Monaco ESM, esbuild для двух самостоятельных extension entrypoints (background ESM, content IIFE), npm, Vitest, ESLint, Playwright. Использовать стабильные совместимые версии, зафиксировать lockfile. Для Monaco workers — Vite `?worker`, локальные ассеты, `MonacoEnvironment.getWorker`, без CDN. Минимальный Chrome 116, проверить совместимость выбранного syntax target и API. Node LTS, поддерживаемый выбранным Vite.

```text
custom-css-studio/
├── AGENTS.md
├── PROMPT.md
├── README.md
├── PROGRESS.md
├── docs/                         # существующая документация
├── package.json
├── package-lock.json
├── tsconfig.json
├── vite.config.ts
├── eslint.config.js
├── vitest.config.ts
├── playwright.config.ts
├── .gitignore
├── .nvmrc
├── scripts/
│   ├── build.mjs                 # build UI, bundle background/content, copy assets
│   └── verify-dist.mjs
├── public/
│   ├── manifest.json
│   └── icons/                    # original 16/32/48/128 px PNGs
├── src/
│   ├── shared/
│   │   ├── types.ts
│   │   ├── messages.ts
│   │   ├── validation.ts
│   │   ├── origin.ts
│   │   └── constants.ts
│   ├── background/
│   │   ├── index.ts              # top-level event registration
│   │   ├── permissions.ts
│   │   ├── registry.ts           # dynamic content script registration
│   │   ├── style-engine.ts       # insert/remove/replace exact CSS
│   │   ├── document-state.ts     # documentId + session state + queues
│   │   └── router.ts
│   ├── content/
│   │   ├── index.ts              # handshake + message router
│   │   ├── dom-context.ts
│   │   ├── picker.ts
│   │   └── selector.ts
│   ├── storage/
│   │   ├── repository.ts
│   │   ├── migrations.ts
│   │   └── backup.ts
│   └── sidepanel/
│       ├── index.html
│       ├── main.ts
│       ├── styles.css
│       ├── state.ts
│       ├── controller.ts
│       ├── editor.ts
│       ├── monaco-workers.ts
│       ├── autocomplete.ts
│       └── settings.ts
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── e2e/
│   └── fixtures/                 # local HTML/CSS pages, two origins
└── dist/                         # generated, load unpacked
    ├── manifest.json
    ├── background.js
    ├── content.js
    ├── sidepanel.html
    ├── icons/
    └── assets/                   # hashed JS/CSS/fonts/workers
```

Структура предлагаемая: менять имена можно, сохранив разделение ответственности. `dist` не коммитить. Vite должен завершать очистку output до записи background/content. Финальный verify-dist проверяет manifest paths и ассеты; не допускаются абсолютные localhost URL, отсутствующие worker или зависимости content.js от внешних chunks.

## Manifest — минимальная заготовка

```json
{
  "manifest_version": 3,
  "name": "Custom CSS Studio",
  "version": "0.1.0",
  "minimum_chrome_version": "116",
  "description": "Local per-site CSS editor with IntelliSense.",
  "permissions": ["storage", "scripting", "sidePanel", "activeTab"],
  "optional_host_permissions": ["http://*/*", "https://*/*"],
  "background": {"service_worker": "background.js", "type": "module"},
  "action": {"default_title": "Custom CSS Studio"},
  "side_panel": {"default_path": "sidepanel.html"},
  "icons": {"16": "icons/16.png", "32": "icons/32.png", "48": "icons/48.png", "128": "icons/128.png"},
  "content_security_policy": {"extension_pages": "script-src 'self'; object-src 'none'; worker-src 'self'; connect-src 'self'; base-uri 'none';"}
}
```

Расширение не содержит статических content scripts для всех сайтов, разрешения `tabs`, `default_popup` или удалённых сценариев. Если адрес активной вкладки скрыт, панель предлагает нажать иконку на этом сайте.

В Chrome for Testing 160 при автоматическом открытии через `openPanelOnActionClick` URL оставался скрыт. Поэтому `action.onClicked` немедленно вызывает `sidePanel.open({windowId})` и обновляет контекст открытой панели. Обработчик получает `activeTab` для адреса. Доступ для CSS и DOM запрашивается отдельно.

## Модель данных

Далее приведены базовые контракты. Реальные типы находятся в `src/shared/types.ts`, журнал сессии описан в `src/background/style-engine.ts`. Дополнительные решения реализации перечислены ниже.

- Общая очередь в service worker упорядочивает изменения сохранённых правил, включая массовый импорт. Применение в разных документах выполняется параллельно с отдельными очередями. Счётчик `revisionClock` сохраняет уникальность версии даже после удаления и повторного создания правила. Один вызов `storage.local.set` может пометить очищенные записи как `null`, при следующем запуске они удаляются.
- Запросы панели идут по порту `studio.v1`. Фоновый обработчик сам назначает идентификатор владельца предпросмотра. Список операций и проверки находятся в `src/shared/messages.ts`. Панель использует `GET_CONTEXT` для нового документа и `LATEST` для проверки конфликта текущего. Снимки DOM не входят в хранилище.
- В `storage.session` ключ `layer:<tabId>:<documentId>` хранит один слой USER с необязательными `owner` и `pending`. Метка `commitPending` позволяет повторить применение после остановки между локальной записью и началом изменения документов. Лимит журнала 8 МиБ. Событие `DOC_GONE` очищает запись при уходе без BFCache. Для закэшированных документов запись нужна при `pageshow`. Если сообщение потерялось, запись может остаться до закрытия вкладки.
- Импорт JSON заменяет настройки и всегда отключает импортированные правила. Для замены существующих записей проверяются ревизии из предварительного просмотра. Сохранённые отдельно черновики могут потребовать разрешения конфликта.

```ts
type OriginKey = string;
interface SiteStyle {
  schemaVersion: 1;
  origin: OriginKey;
  css: string;
  enabled: boolean;
  revision: number;
  updatedAt: number;
}
interface Draft {
  origin: OriginKey;
  css: string;
  baseRevision: number; // 0 for absent saved record
  updatedAt: number;
}
interface Settings {
  schemaVersion: 1;
  theme: 'system' | 'light' | 'dark';
  fontSize: number;
  wordWrap: boolean;
  livePreview: boolean;
  autoSaveCss: boolean;
}
interface DocumentTarget {
  tabId: number;
  documentId: string;
  origin: OriginKey;
}
interface AppliedStyle {
  target: DocumentTarget;
  css: string;
  cssOrigin: 'USER';
  kind: 'saved' | 'preview';
  revision: number;
  previewOwner?: string;
}
```

`storage.local`: keys `style:<origin>`, `draft:<origin>`, `settings`, `schemaVersion`. Store per-origin keys, not a shared object prone to lost updates. All mutations through background repository; serialize writes per origin, use expected revision on Save. On conflict show reload/overwrite with explicit consent and latest revision, never silently overwrite another panel. Apply schema validation and migration. Deletion must coordinate style removal and draft cleanup. `storage.session`: applied-state records keyed by tab+documentId, plus preview metadata/journal. Set storage access to trusted contexts only where supported; content does not read all styles. On browser restart session state clears; new documents handshake. Do not store DOM snapshots in persistent storage.

## Message contracts

Versioned discriminated union: `{v:1,type,requestId,payload}`; responses `{ok:true,data}` or `{ok:false,error:{code,message}}`. Validate both inputs and senders; asynchronous `runtime.onMessage` listeners use `sendResponse` + `return true` where needed for Chrome 116. No `externally_connectable` or page message bridge.

| Message | Direction | Payload / invariant |
|---|---|---|
| DOC_READY | content → background | target derived from sender.tab.id, sender.documentId, sender.url, sender.frameId=0; check grant and exact origin. |
| GET_CONTEXT | panel → background | tabId; resolve current main document, origin, permissions, saved/draft; return opaque target or blocked. |
| GRANT_SYNC | panel → background | origin after direct UI permission request; recheck permission, reconcile registration, inject content if necessary. |
| PREVIEW | panel → background | target, css, panel session id, monotonic sequence; reject stale binding. |
| SAVE | panel → background | target/origin, css, expectedRevision; persist; apply committed layer to matching docs; distinct applied status. |
| SAVE_DRAFT | panel → background | origin, css, baseRevision; revision conflict must remain visible. |
| TOGGLE / DELETE | panel → background | origin, expectedRevision, enabled where needed; serialize and reconcile docs. |
| END_PREVIEW | panel → background | target + preview owner; restore latest committed enabled CSS or remove. |
| DOM_CONTEXT | background → content | exact tab/documentId; response bounded, no page text or values. |
| PICK_START / PICK_CANCEL | background → content | target + picker session id. |
| PICK_RESULT | content → background → panel | session id, valid selector; background derives sender target, panel ignores stale result. |

Use a runtime Port from panel for lifecycle and context subscriptions (not as a guarantee of worker keepalive). On disconnect reconcile that owner's previews, using storage.session metadata; if port drops due to worker restart, panel reconnects, starts fresh binding and safely cleans stale previews. Use `tabs.sendMessage(tabId, msg, {documentId})` where supported. No broadcast of DOM context across tabs.

## Permissions and registration

1. Panel binds active tab from current window, uses known URL from activeTab/host grant, rejects non-HTTP(S) and restricted pages. Grant button calculates Chrome match pattern **before click**; call `chrome.permissions.request({origins:[pattern]})` directly from click gesture (no preceding async operation). Use exact scheme+hostname pattern `https://example.com/*`; Chrome match patterns do not scope port, so extension checks exact URL origin itself. Special cases (localhost, IP, IDN) use validated URL parsing and browser-supported patterns; reject unsupported patterns clearly.
2. After grant, background checks `permissions.contains` and registers a dynamic content script with one exact host pattern per registration (`runAt: 'document_start'`, `allFrames:false`, `persistAcrossSessions:true`, ISOLATED). Derive stable ID from pattern. Reconcile registrations on install/startup/permission add/remove and on demand; reuse shared host permission for different port origins. Do not register blanket patterns even if optional declaration includes wildcards.
3. Existing document: `executeScript` of standalone content.js in top frame after grant. Content script has an idempotent singleton guard; returns handshake. Use actual `documentId` from sender or injection result, not a guessed ID. Reject a handshake if sender is not a top-frame HTTP(S) document with approved host. Exact origin of requested rule/target always checked.
4. `DOC_READY` applies saved CSS only for sender's exact origin and enabled record; no DOM scan automatically on arbitrary docs. Dynamic registration runs at document_start; async storage lookup can still cause flash of original style, no guarantee of zero FOUC.
5. On grant revocation unregister affected patterns (taking overlapping permissions into account), stop DOM work, clear UI binding and attempt remove while access exists. Extension's own revoke button must remove layers/cancel picker BEFORE calling `permissions.remove`. External revoke may prevent removeCSS/messages; warn user to reload if necessary and do not claim clean removal. Keep saved data unless explicitly deleted. See security.

## Style engine: invariants and race handling

- Inject CSS only via `chrome.scripting.insertCSS({target:{tabId,documentIds:[documentId]},css,origin:'USER'})`; removal uses same document target, exact CSS string and origin. `documentIds` and `frameIds` must not both be set. No CSS string interpolation into JS, no shared style element susceptible to page CSP. Use top frame target exclusively.
- Serialize operations per document; maintain desired state with monotonic sequences/revisions, coalesce rapid previews and revalidate target before actual work. A delayed response must not update a new editor binding. Check permission and exact origin again. If old doc no longer exists, drop work, do not retarget. Browser rejects stale document target; handle errors.
- For update, remove previously applied exact CSS before inserting desired layer; empty text or disabled rule means remove only. No stacking old styles. Record state after each API operation; if removal fails unexpectedly, do not blindly insert another layer. Keep journal of prior/next CSS in storage.session for worker interruption; on reconnect reconcile recorded candidates by exact removal then apply desired layer. Treat already-gone documents as normal cleanup. Document crash recovery limits; never claim atomic CSS replacement across APIs.
- Track one effective layer per document, plus preview owner. New panel preview on same document supersedes old ownership; old owner cannot end new owner's preview. Saved update reconciles other matching documents (preserve independently active drafts only if explicitly represented as preview, or end preview with visible conflict); initiating Save promotes preview to committed state. Toggle off overrides all previews. Handle tab close/navigation cleanup. Prevent unbounded session state (CSS size × tabs); deduplicate stored CSS by hash plus equality or define safe budget and return explicit error when exhausted.
- On navigation, bind a new target via handshake; old session cannot write new document. On tab switch, flush pending draft for old origin, cancel picker, end old preview, bind next tab, load corresponding draft/saved and reset DOM suggestions. Preserve per-origin Monaco models or dispose cleanly; do not leak models/providers.
- Reconcile on `tabs.onActivated`, relevant `tabs.onUpdated`, window context changes, content `pageshow` (including BFCache), permission events, panel reconnect. Use per-document queue plus origin write queue; avoid cyclic locking. Durable save success is distinct from application success in one or more tabs.

## Build and verification
`npm run build` → clean output, Vite panel with relative local URLs, esbuild standalone background/content, copy manifest/icons, verify-dist. `npm run dev` may be a watch rebuild into dist with manual extension reload; document exact behavior, no remote HMR in release. `npm run check` → lint/typecheck/unit/build. E2E uses persistent Chromium profile with unpacked extension; test actual Chrome API and worker assets. See 06.
