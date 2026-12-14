/* The application's stylesheet. Its chrome follows Attricat's tokens
 * (@attricat/frame-theme sets them as --ac-* properties, per color mode);
 * the page is paper in either mode, drawn at the sizes the PDF uses
 * (server/core/src/render.rs), with one point as --pt. */
export const css = `
:root { --pt: 1.35px; }
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--ac-background-default); color: var(--ac-text-primary); font-family: var(--ac-font-sans); font-size: 14px; line-height: 1.45; }
button, input, select { font: inherit; color: inherit; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.muted { color: var(--ac-text-secondary); margin: 0; }
.small { font-size: 12px; }
.mono { font-family: var(--ac-font-mono); }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.icon { flex: none; }

.app { padding: 20px 24px 32px; max-width: 1280px; }
.app-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 16px; }
.app-title { font-size: 22px; line-height: 1.3; font-weight: 600; margin: 0 0 4px; }
.app-start { display: grid; gap: 12px; justify-items: start; }
.app-start .app-title { margin: 0; }
.app-start .muted { max-width: 72ch; }

.button { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 0 12px; border: 1px solid var(--ac-border-default); border-radius: var(--ac-radius-control); background: var(--ac-background-surface); cursor: pointer; white-space: nowrap; }
.button:hover:not(:disabled) { background: var(--ac-action-hover); }
.button:disabled { color: var(--ac-text-disabled); cursor: default; }
.button-primary { background: var(--ac-brand-primary); border-color: var(--ac-brand-primary); color: var(--ac-brand-on-primary); }
.button-primary:hover:not(:disabled) { background: var(--ac-brand-primary); filter: brightness(1.08); }
.button-primary:disabled { background: var(--ac-action-disabled); border-color: transparent; }
.button-danger { color: var(--ac-semantic-error-main); }
button:focus-visible, input:focus-visible, select:focus-visible, .editor:focus-visible { outline: 2px solid var(--ac-action-focus); outline-offset: 1px; }

.badge { font-size: 12px; padding: 2px 8px; border-radius: var(--ac-radius-pill); background: var(--ac-semantic-warning-tint); color: var(--ac-semantic-warning-foreground); }
.notice { margin: 0 0 12px; padding: 8px 12px; border-radius: var(--ac-radius-control); border: 1px solid var(--ac-border-subtle); }
.notice-info { background: var(--ac-semantic-info-tint); }
.notice-success { background: var(--ac-semantic-success-tint); }
.notice-error { background: var(--ac-semantic-error-tint); }

.layout { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 24px; align-items: start; }
@media (max-width: 760px) { .layout { grid-template-columns: 1fr; } }
.list ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.list-item { width: 100%; display: flex; align-items: center; gap: 8px; padding: 7px 10px; border: 0; border-radius: var(--ac-radius-control); background: none; text-align: left; cursor: pointer; color: var(--ac-text-secondary); }
.list-item:hover { background: var(--ac-action-hover); }
.list-item-current { background: var(--ac-action-selected); color: var(--ac-text-primary); font-weight: 600; }
.list-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ac-semantic-warning-main); flex: none; }

.work { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; min-width: 0; }
.actions { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; }
.settings { border: 0; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px 16px; }
.setting { display: grid; gap: 4px; align-content: start; }
.setting-label { font-size: 12px; font-weight: 600; color: var(--ac-text-secondary); }
.setting-help { font-size: 12px; color: var(--ac-text-secondary); margin: 0; }
.setting-error { font-size: 12px; color: var(--ac-semantic-error-main); margin: 0; }
.input { min-height: 32px; padding: 4px 10px; border: 1px solid var(--ac-border-default); border-radius: var(--ac-radius-control); background: var(--ac-background-surface); width: 100%; }
.input[aria-invalid="true"] { border-color: var(--ac-semantic-error-main); }
.input-compact { width: auto; }

.toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding: 6px; border: 1px solid var(--ac-border-default); border-radius: var(--ac-radius-surface); background: var(--ac-background-surface); }
.toolbar-table { background: var(--ac-background-inset); }
.toolbar-caption { font-size: 12px; font-weight: 600; color: var(--ac-text-secondary); padding: 0 6px; }
.separator { width: 1px; align-self: stretch; margin: 2px 4px; background: var(--ac-border-subtle); }
.tool { display: inline-flex; align-items: center; gap: 6px; min-height: 30px; min-width: 30px; justify-content: center; padding: 0 8px; border: 1px solid transparent; border-radius: var(--ac-radius-control); background: none; cursor: pointer; }
.tool:hover:not(:disabled) { background: var(--ac-action-hover); }
.tool:disabled { color: var(--ac-text-disabled); cursor: default; }
.tool-pressed { background: var(--ac-action-selected); border-color: var(--ac-border-default); }

.picker { display: grid; gap: 8px; padding: 12px; border: 1px solid var(--ac-border-default); border-radius: var(--ac-radius-surface); background: var(--ac-background-elevated); }
.picker .row { align-items: end; }
.picker-input { flex: 1; min-width: 200px; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { border: 1px solid var(--ac-border-default); border-radius: var(--ac-radius-small); background: var(--ac-background-surface); padding: 2px 8px; font-family: var(--ac-font-mono); font-size: 12px; cursor: pointer; }
.chip:hover { background: var(--ac-action-hover); }
.chip-record { font-family: var(--ac-font-sans); }
.chip-field { font-family: var(--ac-font-sans); display: inline-flex; align-items: baseline; gap: 6px; }
.chip-field code { font-family: var(--ac-font-mono); font-size: 11px; color: var(--ac-text-secondary); }
.chip[aria-disabled='true'] { cursor: default; color: var(--ac-text-disabled); background: none; }
.chip[aria-disabled='true'] code { color: var(--ac-text-disabled); }
.suggest-source { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.suggest-group { display: grid; gap: 4px; }
.blueprint-bar { margin-top: 8px; }

[hidden] { display: none !important; }
.tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--ac-border-default); }
.tab { border: 0; border-bottom: 2px solid transparent; background: none; padding: 6px 12px; margin-bottom: -1px; cursor: pointer; color: var(--ac-text-secondary); }
.tab:hover { color: var(--ac-text-primary); }
.tab-selected { color: var(--ac-text-primary); border-bottom-color: var(--ac-brand-primary); font-weight: 600; }
.record-picker { display: grid; gap: 8px; }
.record-picker .row { align-items: end; }
.chip-current { background: var(--ac-action-selected); border-color: var(--ac-brand-primary); }
.preview .editor-body td, .preview .editor-body th { min-width: 0; }
.preview-missing { color: #8a8a8a; }
.preview-stand-in { color: #8a8a8a; font-style: italic; }
.preview-all-values td:first-child { color: #555; }

/* The page: paper, as the PDF prints it. */
.page { --ink: #1a1a1a; --line: #bfbfbf; color-scheme: light; background: #fff; color: var(--ink); font-family: 'IBM Plex Sans', var(--ac-font-sans); margin: 4px auto 0; width: calc(595 * var(--pt)); max-width: 100%; min-height: calc(420 * var(--pt)); padding: calc(48 * var(--pt)); border: 1px solid var(--ac-border-default); border-radius: 2px; box-shadow: 0 1px 3px rgba(0,0,0,.12); }
.page-letter { width: calc(612 * var(--pt)); }
.page-title-rule { border: 0; border-top: calc(0.5 * var(--pt)) solid var(--line); margin: calc(8 * var(--pt)) 0; }
.editor { outline: none; white-space: pre-wrap; word-wrap: break-word; }
.editor-title { font-size: calc(18 * var(--pt)); line-height: 1.25; font-weight: 700; min-height: 1.25em; }
.editor-body { font-size: calc(10 * var(--pt)); line-height: 1.4; min-height: calc(200 * var(--pt)); }
.editor-body > * { margin: 0; }
.editor-body > * + * { margin-top: calc(8 * var(--pt)); }
.editor-body h2 { font-size: calc(14 * var(--pt)); line-height: 1.3; font-weight: 700; padding-top: calc(6 * var(--pt)); }
.editor-body h3 { font-size: calc(11.5 * var(--pt)); line-height: 1.3; font-weight: 700; padding-top: calc(6 * var(--pt)); }
.editor-body hr { border: 0; border-top: calc(0.5 * var(--pt)) solid var(--line); margin-bottom: calc(8 * var(--pt)); }
.editor-body hr.ProseMirror-selectednode { border-top-color: var(--ac-brand-primary); border-top-width: 2px; }
.editor-body table { border-collapse: collapse; width: 100%; table-layout: fixed; font-size: calc(9.5 * var(--pt)); }
.editor-body td, .editor-body th { border-bottom: calc(0.5 * var(--pt)) solid var(--line); padding: calc(3 * var(--pt)) calc(4 * var(--pt)); vertical-align: top; text-align: left; font-weight: 400; min-width: 3em; position: relative; }
.editor-body th { font-weight: 700; border-bottom-width: calc(1 * var(--pt)); }
.editor-body .selectedCell::after { content: ''; position: absolute; inset: 0; background: rgba(59,130,246,.15); pointer-events: none; }
.editor .field { display: inline-block; padding: 0 .35em; margin: 0 .05em; border-radius: 4px; background: #e8eefc; color: #1d3f8f; font-family: 'IBM Plex Mono', var(--ac-font-mono); font-size: .9em; line-height: 1.35; font-weight: 500; white-space: nowrap; cursor: default; }
.editor .field-record { background: #efe9fb; color: #5a2d9c; font-family: 'IBM Plex Sans', var(--ac-font-sans); }
.editor .field.ProseMirror-selectednode { outline: 2px solid var(--ac-brand-primary); }
.editor-title .field { font-size: .7em; vertical-align: middle; }
.all-values { border: 1px dashed #b6c4e6; border-radius: 4px; padding: calc(4 * var(--pt)); background: #f7f9fe; cursor: default; }
.all-values.ProseMirror-selectednode { outline: 2px solid var(--ac-brand-primary); }
.all-values-caption { font-size: .85em; color: #1d3f8f; margin-bottom: 4px; }
.all-values-grid { display: grid; grid-template-columns: 2fr 3fr; font-size: calc(9.5 * var(--pt)); color: #8a8a8a; font-family: 'IBM Plex Mono', var(--ac-font-mono); }
.all-values-grid span { border-bottom: calc(0.5 * var(--pt)) solid var(--line); padding: calc(3 * var(--pt)) calc(4 * var(--pt)); }
.editor { position: relative; }
.editor.is-empty::before { content: attr(data-placeholder); position: absolute; inset: 0 auto auto 0; color: #9a9a9a; pointer-events: none; font-weight: 400; }
.editor-title.is-empty::before { font-size: .6em; line-height: 2.1; }
.page .editor:focus-visible { outline: 1px dashed var(--ac-border-strong); outline-offset: 6px; }
.ProseMirror-gapcursor { display: none; }
.layout-columns { display: flex; gap: calc(16 * var(--pt)); align-items: flex-start; }
.layout-column { flex: 1 1 0; min-width: 0; }
.layout-box { padding: calc(8 * var(--pt)); border-radius: calc(2 * var(--pt)); }
.layout-box-border { border: calc(0.5 * var(--pt)) solid #999; }
.layout-box-fill { background: #f2f2f2; }
.layout-column > *, .layout-box > * { margin: 0; }
.layout-column > * + *, .layout-box > * + * { margin-top: calc(8 * var(--pt)); }
/* In the editor, where a column or a box ends; the PDF draws no outline. */
.editor .layout-column { outline: 1px dashed #c9d3ea; outline-offset: 3px; }
.editor .layout-box:not(.layout-box-border) { outline: 1px dashed #c9d3ea; outline-offset: -1px; }
.preview .preview-gap { height: calc(8 * var(--pt)); }
.below-page { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; width: calc(595 * var(--pt)); max-width: 100%; margin: 0 auto; }
`;
