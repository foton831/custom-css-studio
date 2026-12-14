# 05. План реализации для Codex

Выполнять последовательно. Каждый milestone завершать проверкой, записью фактических результатов в PROGRESS.md и устранением блокирующих ошибок. Не делать git push и не публиковать. Вносить изменения в архитектуру только с объяснением.

| Этап | Задачи | Условие завершения |
|---|---|---|
| M0 — Bootstrap | Node/npm, package.json, lockfile, TypeScript strict, lint/test/build scripts, manifest, icons, side panel, background/content bundles. | `npm run check` проходит; dist структурно валиден. |
| M1 — Monaco spike | CSS contribution, local editor/CSS workers, theme, model, IntelliSense, diagnostics, formatting. | Реальный extension smoke test либо явно незавершённый manual check; нет CSP/worker errors. |
| M2 — Data & permissions | Origin normalization, runtime schema, storage/migrations, revisions, host grant UI, registration reconciliation. | Unit/integration tests; no blanket grant. |
| M3 — Style lifecycle | Document handshake, inject/remove USER CSS, preview queue, save, disable, reload, tab switch, restart, permission removal. | Две вкладки и два origin не конфликтуют; нет stale injection; reload восстанавливает saved CSS. |
| M4 — DOM & picker | Bounded scan, context-aware completion provider, escaping, overlay, selector generator, cleanup. | DOM suggestions + native IntelliSense; picker works and cancels. |
| M5 — Product UX | Draft recovery, auto-save CSS toggle, settings, management, CSS/JSON import/export, error states, keyboard/a11y. | Обязательные F01–F16 выполнены. |
| M6 — Hardening | Race tests, MV3 CSP audit, storage quota, permission denial/revoke, large DOM, E2E, manual install docs. | `npm ci`, `npm run check`, E2E where possible; final dist and honest verification report. |

## Рекомендуемый порядок внутри milestone

- Сначала создать тесты для чистых функций и контрактов, затем реализацию; Chrome API изолировать адаптерами для unit tests, production использует реальные API.
- Первым вертикальным срезом после Monaco сделать grant → `body { outline: ... !important; }` → preview → save → reload → disable. После успешного среза добавлять сложные UI features.
- Не заменять E2E мок-тестами: мок пригоден для проверки протокола, но не CSP, workers, реальной инъекции, browser permission gestures или lifecycle.
- При ограниченной среде браузера продолжать разработку и unit/build проверки. Зафиксировать неподтверждённые сценарии как NOT RUN и оставить точные шаги.

## Deliverables

Исходники, lockfile, сборочные и тестовые скрипты, обновлённый README, PROGRESS, локальная сборка `dist/` с manifest, bundled workers, icons. Опционально ZIP содержимого dist для передачи, без node_modules и секретов. Итоговый отчёт: выполненные требования, реальные команды и результаты, версия Chrome/Node если тестировались, известные дефекты, путь для Load unpacked.
