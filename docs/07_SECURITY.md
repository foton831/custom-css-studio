# 07. Безопасность и приватность

## Модель доверия
Extension pages и background — привилегированный код. Content script isolated world взаимодействует с недоверенным DOM. Любой CSS, импортированный JSON, DOM identifiers, сообщения и данные storage валидируются. Страница не должна иметь API для управления расширением. Chrome host grant — внешний механизм; расширение дополнительно проверяет точный origin, documentId, frame и panel binding.

## Обязательные ограничения

- Manifest permissions только storage, scripting, sidePanel, activeTab; optional host http/https patterns с запросом одного конкретного host по явному жесту. Не использовать `<all_urls>` обязательным grant, tabs, webRequest, cookies, browsing history, clipboard permission, unlimitedStorage, nativeMessaging, userScripts и расширенные permissions без нового обоснованного требования.
- Не использовать remote executable code, CDN, eval, new Function, inline event handlers, MAIN world, externally_connectable, HTML injection из DOM data. Только packaged local JS/worker assets. Без обхода Chrome CSP или установки insecure browser flags в пользовательскую инструкцию.
- Content script не читает cookies, localStorage сайта, form values, page text, network requests, credentials, selection text, sensitive attributes. Не сохраняет DOM snapshots на диск, не передаёт их внешним сервисам. Классы и ID сами могут содержать чувствительные сведения, поэтому ограничить их local transient memory и не включать в logs или export.
- Проверять sender.id, frameId, sender.tab, sender.documentId, sender.url, разрешения и тип сообщения. Для панельных команд проверять extension page URL/port session, не доверять произвольному tabId/origin от payload. Не принимать page-window messages. Устаревший documentId никогда не превращать в текущий active tab.
- Ограничивать размер CSS/JSON/snapshot, типы и схему, не использовать небезопасное object merge при импорте. JSON schema/version строго проверяется; неизвестные keys игнорировать или отвергать осознанно; `__proto__`, `constructor`, `prototype` не трактовать как структурные ключи. Без silent data loss. Путь имени экспортируемого файла безопасен.
- Import — только text; никаких выполнения JavaScript, HTML или запуска произвольного кода. Новый импортированный origin выключен, grant не запрашивается автоматически. Не отправлять CSS или telemetry наружу.
- Пользовательский CSS может содержать `url()`, `@import`, `@font-face` и другие внешние ресурсы, вызывать сетевые запросы, менять вид форм и скрывать предупреждения. Offline-first относится к самому расширению, а не произвольному CSS. Показывать постоянное краткое предупреждение в import dialog и дополнительное предупреждение при обнаружении внешних URL (best effort, не гарантия блокировки и не security boundary). Не обещать sandboxing CSS. Рекомендовать доверенные стили.
- Сохранённые стили доступны локально в Chrome profile, не шифруются приложением. Не хранить секреты в CSS, не включать CSS/DOM data в диагностические логи по умолчанию. Export — явное действие пользователя.
- Permission revoke: удалять внедрённый CSS перед собственным отзывом доступа. Если grant отозван через Chrome, API removal может быть уже недоступен. Сообщить о возможном оставшемся слое до reload; не выполнять работу без доступа. Не удалять saved data молча.
- Недоступные страницы (chrome://, Chrome Web Store и другие защищённые URL, file://, extension pages) исключены. iframe и shadow root не поддерживаются MVP. Обрабатывать запреты browser API как ошибки, не пытаться обходить.

## Release audit

Проверить manifest и bundled dependencies, npm lockfile, отсутствие external script URLs, eval/unsafe-eval и ненужных permissions. `npm audit` при наличии сети; не выполнять `npm audit fix --force` без анализа. Проверить licenses/notices для Monaco и остальных библиотек. Указать обнаруженные нерешённые vulnerabilities и причины. Не публиковать без запроса.
