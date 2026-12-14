import * as monaco from 'monaco-editor/editor'
import 'monaco-editor/features/register.all'
import 'monaco-editor/languages/definitions/css/register'
import 'monaco-editor/languages/features/css/register'
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker'
import CssWorker from 'monaco-editor/language/css/css.worker.js?worker'
import type { Settings } from '../shared/types'

export function createEditor(host: HTMLElement, diagnostics: HTMLElement, report: (error: unknown) => void) {
  self.MonacoEnvironment = {
    getWorker(_module, label) {
      try {
        const worker = ['css', 'scss', 'less'].includes(label) ? new CssWorker() : new EditorWorker()
        worker.addEventListener('error', () => report(new Error(label + ' worker failed. Reload the extension.')))
        return worker
      } catch (error) {
        report(error)
        throw error
      }
    },
  }
  const editor = monaco.editor.create(host, {
    model: null, automaticLayout: true, minimap: { enabled: false },
    ariaLabel: 'Site CSS', lineNumbersMinChars: 2, lineDecorationsWidth: 10,
    scrollBeyondLastLine: false, fixedOverflowWidgets: true, padding: { top: 12, bottom: 12 },
    quickSuggestions: { other: true, strings: false, comments: false }, suggestOnTriggerCharacters: true,
    bracketPairColorization: { enabled: true }, matchBrackets: 'always', colorDecorators: true,
    hover: { enabled: 'on' }, folding: true, stickyScroll: { enabled: false },
    fontFamily: 'Consolas, "Courier New", monospace', fontLigatures: false,
    links: false, renderWhitespace: 'selection', suggest: { showWords: false },
    wordBasedSuggestions: 'off', unicodeHighlight: { ambiguousCharacters: false },
  })
  const markers = () => {
    const model = editor.getModel()
    const issues = model ? monaco.editor.getModelMarkers({ resource: model.uri }) : []
    const errors = issues.filter(m => m.severity === monaco.MarkerSeverity.Error).length
    const warnings = issues.filter(m => m.severity === monaco.MarkerSeverity.Warning).length
    diagnostics.textContent = errors + ' error' + (errors === 1 ? '' : 's') + ' · ' + warnings + ' warning' + (warnings === 1 ? '' : 's')
  }
  const listener = monaco.editor.onDidChangeMarkers(markers)
  // Monaco uses the OS default when a new model has no newline. Make
  // brand-new rules portable and honor CRLF when loading or importing CSS.
  const lineEnding = (css: string) => css.includes('\r\n')
    ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF
  function load(origin?: string, value = '') {
    const old = editor.getModel()
    editor.setModel(null)
    old?.dispose()
    if (origin) {
      const uri = monaco.Uri.from({ scheme: 'inmemory', path: '/' + encodeURIComponent(origin) + '/site.css' })
      const model = monaco.editor.createModel(value, 'css', uri)
      model.setEOL(lineEnding(value))
      model.updateOptions({ tabSize: 2, insertSpaces: true })
      editor.setModel(model)
    }
    markers()
  }
  function change(range: monaco.IRange, text: string, whole = false) {
    editor.pushUndoStop()
    if (whole) editor.getModel()?.pushEOL(lineEnding(text))
    editor.executeEdits('studio', [{ range, text, forceMoveMarkers: true }])
    editor.pushUndoStop()
    editor.focus()
  }
  return {
    editor, monaco, load,
    configure(settings: Settings, dark: boolean) {
      monaco.editor.setTheme(dark ? 'vs-dark' : 'vs')
      editor.updateOptions({ fontSize: settings.fontSize, wordWrap: settings.wordWrap ? 'on' : 'off' })
    },
    async format() {
      const format = editor.getAction('editor.action.formatDocument')
      if (!format?.isSupported()) throw new Error('CSS formatter is starting. Try Format again.')
      await format.run()
      editor.focus()
    },
    replace(css: string) {
      const model = editor.getModel()
      if (model) change(model.getFullModelRange(), css, true)
    },
    insert(selector: string) {
      const model = editor.getModel()
      if (!model) return
      const end = model.getFullModelRange().getEndPosition()
      change(monaco.Range.fromPositions(end), (model.getValueLength() ? '\n\n' : '') + selector + ' {\n  \n}')
      const pos = { lineNumber: model.getLineCount() - 1, column: 3 }
      editor.setPosition(pos)
      editor.revealPositionInCenterIfOutsideViewport(pos)
    },
    dispose() { listener.dispose(); load(); editor.dispose() },
  }
}
