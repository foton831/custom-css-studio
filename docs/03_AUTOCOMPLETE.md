# 03. CSS IntelliSense, DOM autocomplete и Element Picker

## Monaco: штатный CSS language service

- Подключить Monaco ESM и зарегистрировать CSS language contribution. Модель создаётся с language `css`; URI уникальный для origin (с безопасным кодированием), не для активного таба.
- Подключить editor worker и CSS worker локально через Vite `?worker`. Сопоставить CSS/SCSS/LESS labels с CSS worker, остальные с editor worker; продукт поддерживает только CSS. Настроить `globalThis.MonacoEnvironment.getWorker` до создания редактора. Проверить импорты по версии Monaco, используемой в lockfile.
- Включить quick suggestions, suggest on trigger characters, hover, validation, color decorators, bracket matching, форматирование и Ctrl+Space. Использовать стандартную поддержку Monaco, не писать собственный список CSS properties.
- Действия Format Document, Undo/Redo, Find, Save (Ctrl/Cmd+S) должны реально выполняться. Ошибки worker показывать явно, не скрывать переход на fallback.
- Не отключать диагностику для удобства. Настроить разумные severity levels и показать число errors/warnings из markers текущей модели. Не блокировать сохранение невалидного CSS.

## Собственный completion provider

Использовать `monaco.languages.registerCompletionItemProvider('css', ...)`, добавляющий кандидатов к встроенному провайдеру. Зарегистрировать один раз, dispose при закрытии. Провайдер получает только snapshot активного целевого документа; не делает полный DOM scan на каждое нажатие. Не заменять стандартный IntelliSense. Проверить, что совместно появляются CSS properties/values и DOM candidates в подходящем контексте.

| Контекст | Кандидаты | Пример |
|---|---|---|
| Selector, после `.` | классы DOM | `.nav` → `.navbar`, `.nav-item` |
| Selector, после `#` | id элементов | `#hea` → `#header` |
| Selector, начало слова | теги страницы | `art` → `article` |
| Declaration value, внутри `var(` | имена custom properties | `var(--pri` → `var(--primary-color)` |
| Declaration property, после `--` | custom properties | `--spa` → `--spacing` |

- Использовать токены/контекст CSS для отличия selector от declaration, строки и комментария. `#` внутри `color: #...` не вызывает ID suggestions. Учитывать `@media`, вложенные блоки, псевдоклассы и selector lists. При неопределённом контексте лучше не добавлять DOM-подсказку. Можно использовать подходящий локальный CSS parser, если токенизации недостаточно.
- Replacement range должен заменять только текущий CSS token, корректно работать в середине строки, не дублировать `.`, `#`, `--`, скобки и закрывающие `)`. Учитывать escaped identifiers и пробелы. Использовать `CSS.escape` для необработанных классов и ID; не экранировать целый составной selector.
- Подсказки имеют понятные `label`, `kind`, `detail`, `filterText`, `sortText` и `insertText`. Показывать до 100 совпадений, сортировать по prefix match, затем частоте и имени. Не вставлять HTML, не доверять строкам от страницы, исключить управляющие символы и слишком длинные токены.
- При обновлении snapshot игнорировать устаревшие ответы после переключения вкладки/навигации. Completion result не может содержать значения из предыдущего origin.

## DOM snapshot (только после явного доступа)

```ts
interface DomSnapshot {
  documentId: string;
  collectedAt: number;
  classes: Array<{ name: string; count: number }>;
  ids: Array<{ name: string; count: number }>;
  tags: Array<{ name: string; count: number }>;
  customProperties: string[];
  truncated: boolean;
}
```

Сканировать DOM top frame ограниченным TreeWalker, до 10 000 элементов или 150 мс суммарной работы на snapshot, разбивать на порции, yield между ними. До 2 000 уникальных классов, 1 000 ID, 200 тегов, 1 000 CSS-переменных; длина имени до 256 UTF-16 code units; общий сериализованный payload до 512 KiB. Не включать текст, values форм, URL, произвольные атрибуты или содержимое HTML. Исключить элементы picker overlay и внутренние служебные узлы. CSS custom properties: имена из inline style declarations, document.styleSheets.cssRules с ограниченной рекурсией, computed style root/выбранного элемента если доступно; ловить SecurityError на cross-origin CSSOM и пропускать недоступные стили. Не загружать stylesheet через fetch. Не обещать все переменные, включая cross-origin stylesheets и shadow DOM. Не отправлять значения переменных. Для CSSOM также использовать общий time/budget лимит.

Обновлять snapshot по запросу при привязке панели, кнопке Refresh DOM, после picker и по необходимости на Ctrl+Space при устаревшем кэше. MutationObserver опционально помечает snapshot dirty (debounce 500–1000 мс, без rescans при закрытой панели). Хранить только в памяти, максимум для активного binding. Не сканировать DOM для всех вкладок на фоне.

## Element Picker

1. Пользователь нажимает Pick element. Panel передаёт session id и document target. Content проверяет, что picker ещё не запущен, создаёт overlay с `pointer-events:none`, подсвечивает `getBoundingClientRect()` элемента, отслеживает scroll/resize через requestAnimationFrame.
2. Использовать capture listeners только на период выбора. Нажатие по элементу в режиме picker подавляет обычный click, не активирует ссылку/кнопку; Esc отменяет. Не оставлять listeners после success/cancel/timeout (например, 60 секунд)/pagehide/смены вкладки. Не трогать page-owned DOM styles.
3. Генератор selector: уникальный ID с `CSS.escape`, затем устойчивый тег и набор классов; если недостаточно — ограниченная цепочка предков и `:nth-of-type`. Проверить `document.querySelectorAll(selector)` в try/catch: preferred exact match именно выбранного элемента. Не читать data-* values или form values. Если селектор уникализирован структурно, отметить его как potentially fragile. Для неподдерживаемого элемента показать понятное сообщение.
4. Content отправляет только селектор и session id; background валидирует sender и маршрутизирует только владельцу picker. Panel игнорирует запоздалый результат. Вставить через Monaco `executeEdits` в подходящее место (по умолчанию конец модели): `selector {\n  \n}`; курсор внутри блока. Операция должна отменяться одним Undo.

Тесты: escaped ids/classes (`md:hover`, `2xl`, точки, Unicode), duplicate ID, nested selectors, `color: #fff`, `var(--x)`, комментарии, CSSOM SecurityError, большая страница, SPA mutation, Esc, navigation during picker.
