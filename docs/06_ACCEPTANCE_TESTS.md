# 06. Критерии приёмки и тестирование

Каждый тест имеет статус PASS / FAIL / NOT RUN. PASS означает наблюдаемый результат или успешно выполненный автоматический тест, а не наличие кода. Unit tests — Vitest; integration — адаптеры Chrome APIs; E2E — Playwright persistent Chromium context с загруженным dist и локальным fixture server на двух origins (например, localhost на двух портах). Для проверки различий хостов добавить localhost и 127.0.0.1. Использовать отдельный временный профиль, не личный браузер. Проверку permissions prompt, toolbar click и side panel при необходимости проводить вручную: автоматизация страницы sidepanel.html сама по себе не доказывает интеграцию Chrome Side Panel.

| ID | Проверка | Ожидаемый результат |
|---|---|---|
| A01 | Clean npm ci, check, build, dist audit | Команды успешны; все entrypoints/worker assets на месте. |
| A02 | Load unpacked в Chrome 116+ | Нет manifest errors, action открывает панель. |
| A03 | Первый запуск без grant | Нет обязательных host permissions, DOM scan и CSS injection отсутствуют. |
| A04 | Grant/deny для A, переключение на B | Только выбранный host разрешён; B не обработан без соответствующего grant. При скрытом URL — подсказка кликнуть action. |
| A05 | URL scope: protocol, hostname, port | Правила не смешиваются. Даже если browser grant покрывает разные порты, extension rule scope точный. |
| A06 | Monaco: `back`, `display: fl`, hover, Ctrl+Space | Native property/value suggestions, hover docs, no worker/CSP errors; работает offline на уже открытом fixture. |
| A07 | Невалидный CSS и Format | Появляется marker; форматирование корректно; Save не блокируется диагностикой. |
| A08 | Live preview, 20 быстрых правок | Последнее значение побеждает, нет накопленных CSS rules, не требуется reload. |
| A09 | Две вкладки A, вкладка B | Preview только на инициирующем документе. Save применяет правило на A tabs, B не меняется. |
| A10 | Reload, new tab, browser restart | Saved enabled CSS восстановлен, unsaved draft не стал committed. |
| A11 | Toggle off/on, delete | Off убирает слой, сохраняет CSS; On возвращает saved; delete удаляет запись и слой. |
| A12 | Переключение вкладок во время debounce и DOM scan | Old request не попадает в новый документ; origin/model/suggestions совпадают. |
| A13 | Навигация в том же tabId (A→B и A→A) | Старый documentId отвергнут, новый document получает только своё saved правило. |
| A14 | Закрытие панели и reconnect | Draft сохранён после debounce; preview restored to saved при штатном disconnect/reconcile. |
| A15 | Перезапуск service worker во время preview | Session journal позволяет согласовать слой; повторная инъекция не накапливается. |
| A16 | Две панели сохраняют одну revision | Нет silent lost update; явный conflict и корректное разрешение. |
| A17 | DOM suggestions `.nav`, `#hero`, `art`, `var(--pri` | Кандидаты текущего DOM, правильный range/escaping, без повторного символа `#`/`.`/`)`. |
| A18 | `color: #fff`, комментарии, строки, nested CSS | Нет нерелевантных DOM candidates; стандартный IntelliSense сохранён. |
| A19 | Picker на сложном классе `md:hover`, ID `2xl` | Валидный selector, проверенное совпадение, вставка CSS block, undo. |
| A20 | Picker Esc, tab switch, timeout, navigation | Нет зависшей подсветки/listeners, обычные клики восстановлены. |
| A21 | Large DOM, cross-origin CSSOM, SPA changes | Лимиты соблюдены, UI не зависает, SecurityError обработан, refresh актуализирует список. |
| A22 | Import/export CSS и JSON round trip | Unicode/переносы сохранены, schema validated, без auto grant; malformed/oversize отвергнуты. |
| A23 | Revoke через UI и Chrome settings | UI revoke очищает слой до отзыва; внешний revoke блокирует дальнейшую работу, при невозможности очистки предлагает reload. |
| A24 | chrome://, Web Store, file://, iframe/shadow | Нет инъекции в неподдерживаемые цели, понятный статус, top frame only. |
| A25 | CSS `!important`, author specificity, empty CSS | Предсказуемая cascade, USER origin одинаков для insert/remove, empty снимает слой. |
| A26 | Quota/API errors, stale responses, corrupt storage | Понятная ошибка, draft не уничтожен, нет ложного Saved/Applied. |
| A27 | Theme/font/wrap/auto-save, keyboard, 280px | Settings persist, controls accessible, Save shortcut работает, no overflow. |
| A28 | Privacy audit + offline smoke | Нет remote executable code, analytics, backend, fetch DOM/CSSOM, cookie access. Пользовательский CSS external URL риск задокументирован. |
| A29 | Auto-save CSS off/on | Off — только draft; On после debounce сохраняет revision и применяет на matching tabs; конфликт не перезаписывается автоматически. |
| A30 | Backup restore and site manager | New rules disabled, explicit permission/enable, delete/revoke independent. |

## Минимальные fixture pages

A и B имеют `.navbar`, `#hero`, `<article>`, `:root { --primary-color: #036; }`, уникальные классы для отличия origin, duplicate IDs, escaped classes, nested children, кнопку и ссылку для picker. Тест большого DOM генерирует много элементов локально. Добавить stylesheet, недоступный по CSSOM из другого origin, и SPA mutation button. Не использовать личные аккаунты/реальные сайты для E2E.

## Ручная проверка перед выпуском

1. Установить dist в отдельном Chrome profile, открыть fixture или обычную HTTPS-страницу, открыть панель через action.
2. Проверить Grant access, CSS suggestions `background-`, `display: fl`, diagnostics, format, live preview, Save.
3. Открыть вторую вкладку того же origin и другой origin; переключаться во время ввода, проверить reload и disable.
4. Проверить DOM autocomplete и picker, draft after close, export/import, settings, revoke, browser restart. Открыть DevTools side panel и service worker, убедиться в отсутствии uncaught errors и CSP violations.
5. Записать версию браузера, тесты, результаты, любые воспроизводимые дефекты. Не считать непроверенную установку успешной.
