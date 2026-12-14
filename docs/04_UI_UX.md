# 04. UI/UX

## Основная панель

Минималистичный IDE-подобный интерфейс. Не использовать внешний UI-kit без необходимости. Monaco занимает основную область, панель прокручивается только там, где это нужно. Английский UI MVP; системная тема по умолчанию.

```text
┌─────────────────────────────────────┐
│ Custom CSS Studio             [⚙]  │
│ https://chatgpt.com          [ON]   │
│ ● Access granted · Draft changes   │
├─────────────────────────────────────┤
│ [Pick] [Refresh DOM] [Format]       │
│ [Live Preview ✓] [Auto-save CSS □]  │
├─────────────────────────────────────┤
│ 1  main {                           │
│ 2    max-width: 1200px;             │
│ 3    margin: auto;                  │
│ 4    back│                          │
│      ┌──────────────────────────┐   │
│      │ background               │   │
│      │ background-color         │   │
│      │ background-image         │   │
│      └──────────────────────────┘   │
│ 5  }                                │
│                                     │
│                                     │
├─────────────────────────────────────┤
│ CSS · 0 errors · 0 warnings         │
│ [Revert draft]             [Save]   │
│ [Import] [Export]            [⋯]    │
└─────────────────────────────────────┘
```

## Состояния и поведение

| Состояние | Что показываем / что доступно |
|---|---|
| No tab URL | Click the extension icon on this site; нет фиктивного URL. |
| Restricted page | CSS cannot be applied here; редактор не активен. |
| Permission needed | Origin, Grant access; краткое объяснение, зачем нужен доступ. |
| Permission denied | Доступ не выдан; повторить по клику, никакой инъекции. |
| Loading | Editor read-only до получения корректного target. |
| Ready, no saved rule | Пустой редактор, preview разрешён, Save создаёт правило. |
| Draft differs from saved | Draft changes, кнопки Save/Revert; отличать draft persisted от applied. |
| Saved | Saved timestamp/revision, Applied to N tabs либо отдельный статус ошибки. |
| Disabled | Содержимое редактируемо, preview не активен; переключатель off. |
| Conflict | Другой редактор сохранил новую revision; Reload saved / Overwrite explicitly. |
| Error | Краткая причина и доступное действие Retry, Reload tab, Grant access; не терять черновик. |
| Picker active | Click an element on the page · Esc to cancel; Cancel picker. |

## Настройки и управление
- Theme system/light/dark; font 11–24 px; word wrap; live preview on по умолчанию; auto-save CSS off. Показывать подсказку о том, что auto-save распространяет изменения на все соответствующие вкладки.
- Site management: список сохранённых origins, включённость, дата изменения, наличие grant; открыть/удалить правило, отключить, отозвать доступ. Удаление и revoke — отдельные действия, подтверждение destructive actions. Управление правилом для неактивного сайта не должно случайно применять его к активному origin.
- Import CSS: ограниченный файл UTF-8, предварительный просмотр, подтверждение замены draft; Save применяется отдельно. Export CSS: выбрать saved или draft, безопасное имя файла. Backup JSON: saved rules и settings; черновики по умолчанию не включать. Показать план merge/replace и конфликтов; новые импортированные правила disabled по умолчанию, существующие не активировать без явного согласия.
- Горячие клавиши: Ctrl/Cmd+S — Save, Ctrl+Space — suggestions (если OS не перехватывает), Ctrl/Cmd+Z — Undo, Esc — picker cancel / стандартное Monaco поведение. Format через видимую кнопку и штатную команду.
- Accessibility: native buttons/checkboxes, доступные labels для icons, aria-live для состояния, видимый focus, контраст, no color-only status, управление с клавиатуры. Responsive layout, никаких кнопок за пределами 280 px viewport.
