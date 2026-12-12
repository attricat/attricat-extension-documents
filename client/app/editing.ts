/* The ProseMirror editors of the Templates application: a body editor and
 * a one-line title editor, the commands the toolbar runs, and the rules
 * that keep tables in a shape the body text can say. */
import { baseKeymap, setBlockType } from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import { InputRule, inputRules } from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import type { Node, NodeType, Schema } from 'prosemirror-model';
import { EditorState, Plugin, Selection, TextSelection, type Command, type Transaction } from 'prosemirror-state';
import {
  addColumnAfter,
  addRowAfter,
  deleteColumn,
  deleteRow,
  deleteTable,
  goToNextCell,
  isInTable,
  selectedRect,
  tableEditing,
} from 'prosemirror-tables';
import { EditorView, type NodeView } from 'prosemirror-view';
import {
  bodySchema,
  parseBody,
  parseTitle,
  recordValues,
  serializeBody,
  serializeTitle,
  titleSchema,
  withFields,
  type Align,
} from './document';

export const maximumColumns = 8;

export type Labels = {
  field: (code: string) => string;
  allValues: string;
  allValuesCode: string;
  allValuesValue: string;
  placeholder: string;
  label: string;
};

/* ------------------------------------------------------------ commands -- */

const { paragraph, heading, table, table_row, table_header, table_cell, rule, all_values, hard_break } = bodySchema.nodes;

export const setParagraph = setBlockType(paragraph);
export const setHeading = (level: 1 | 2) => setBlockType(heading, { level });

/* Inserts a field where the selection is. */
export const insertField =
  (code: string): Command =>
  (state, dispatch) => {
    const type = state.schema.nodes.field;
    const { $from } = state.selection;
    if (!$from.parent.canReplaceWith($from.index(), $from.index(), type)) return false;
    if (dispatch) dispatch(state.tr.replaceSelectionWith(type.create({ code })).scrollIntoView());
    return true;
  };

/* Replaces the selection with a block, splitting the paragraph it is in.
 * The cursor goes into a table's first cell, or after any other block,
 * into a paragraph added for it at the end of the body. */
const insertBlock =
  (create: () => Node): Command =>
  (state, dispatch) => {
    if (isInTable(state) || !state.selection.$from.parent.isTextblock) return false;
    if (!dispatch) return true;
    const node = create();
    const tr = state.tr.replaceSelectionWith(node, false);
    if (!tr.doc.lastChild?.isTextblock) tr.insert(tr.doc.content.size, paragraph.create());
    let at = -1;
    tr.doc.forEach((child, offset) => {
      if (child === node) at = offset;
    });
    if (at >= 0)
      tr.setSelection(
        node.type === table
          ? TextSelection.create(tr.doc, at + 3)
          : Selection.near(tr.doc.resolve(at + node.nodeSize)),
      );
    dispatch(tr.scrollIntoView());
    return true;
  };

export const insertRule = insertBlock(() => rule.create());
export const insertAllValues = insertBlock(() => all_values.create());
export const insertTable = insertBlock(() =>
  table.create(null, [
    table_row.create(null, [table_header.create(), table_header.create()]),
    table_row.create(null, [table_cell.create(), table_cell.create()]),
  ]),
);

export const addRow = addRowAfter;
export const removeRow = deleteRow;
export const removeColumn = deleteColumn;
export const removeTable = deleteTable;
export const addColumn: Command = (state, dispatch) =>
  isInTable(state) && selectedRect(state).map.width < maximumColumns && addColumnAfter(state, dispatch);

const tableAround = (state: EditorState): { node: Node; pos: number } | null => {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1)
    if ($from.node(depth).type === table) return { node: $from.node(depth), pos: $from.before(depth) };
  return null;
};

export const hasHeaderRow = (tableNode: Node) => {
  const first = tableNode.firstChild;
  return first !== null && first.childCount > 0 && first.content.content.every((cell) => cell.type === table_header);
};

/* Turns the first row into a header row, or back into an ordinary row. */
export const toggleHeaderRow: Command = (state, dispatch) => {
  const found = tableAround(state);
  if (!found) return false;
  if (!dispatch) return true;
  const header = hasHeaderRow(found.node);
  const tr = state.tr;
  let pos = found.pos + 2;
  found.node.firstChild?.forEach((cell) => {
    tr.setNodeMarkup(pos, header ? table_cell : table_header, { ...cell.attrs, align: 'left' });
    pos += cell.nodeSize;
  });
  dispatch(tr);
  return true;
};

export const isHeaderRowOn = (state: EditorState) => {
  const found = tableAround(state);
  return found !== null && hasHeaderRow(found.node);
};

/* Aligns the selected column. Alignment is saved on a table's header row,
 * so a table without one cannot be aligned. */
export const alignColumn =
  (align: Align): Command =>
  (state, dispatch) => {
    if (!isInTable(state) || !isHeaderRowOn(state)) return false;
    if (!dispatch) return true;
    const rect = selectedRect(state);
    const tr = state.tr;
    for (let column = rect.left; column < rect.right; column += 1) {
      const cellPos = rect.tableStart + rect.map.map[column];
      const cell = tr.doc.nodeAt(cellPos);
      if (cell) tr.setNodeMarkup(cellPos, undefined, { ...cell.attrs, align });
    }
    dispatch(tr);
    return true;
  };

/* The alignment of the column the selection is in. */
export const columnAlign = (state: EditorState): Align | null => {
  if (!isInTable(state)) return null;
  const rect = selectedRect(state);
  return (rect.table.firstChild?.child(rect.left)?.attrs.align as Align | undefined) ?? 'left';
};

/* A table's shape after any edit: a header, if there is one, is the whole
 * first row; other rows have ordinary cells; every cell of a column takes
 * the header's alignment, and a table without a header is left-aligned. */
const tableShape = new Plugin({
  appendTransaction: (transactions, _old, state) => {
    if (!transactions.some((transaction) => transaction.docChanged)) return null;
    const tr = state.tr;
    state.doc.descendants((node, pos) => {
      if (node.type !== table) return node.type.name === 'doc';
      const first = node.firstChild;
      const header = first !== null && first.content.content.some((cell) => cell.type === table_header);
      const aligns: Align[] = [];
      let rowPos = pos + 1;
      node.forEach((row, _offset, rowIndex) => {
        let cellPos = rowPos + 1;
        row.forEach((cell, _cellOffset, column) => {
          const type = header && rowIndex === 0 ? table_header : table_cell;
          if (rowIndex === 0) aligns.push(header ? ((cell.attrs.align as Align) ?? 'left') : 'left');
          const align = aligns[column] ?? 'left';
          if (cell.type !== type || cell.attrs.align !== align)
            tr.setNodeMarkup(tr.mapping.map(cellPos), type, { ...cell.attrs, align });
          cellPos += cell.nodeSize;
        });
        rowPos += row.nodeSize;
      });
      return false;
    });
    return tr.docChanged ? tr : null;
  },
});

export const isActiveBlock = (state: EditorState, type: NodeType, attrs?: Record<string, unknown>) => {
  const { $from, to } = state.selection;
  if (to > $from.end()) return false;
  const parent = $from.parent;
  return parent.type === type && (!attrs || Object.entries(attrs).every(([key, value]) => parent.attrs[key] === value));
};

/* --------------------------------------------------------------- rules -- */

const fieldRule = (schema: Schema) =>
  new InputRule(/\{\{\s*([a-z0-9_-]{1,64}|record\.(?:id|fingerprint|values))\s*\}\}$/, (state, match, start, end) => {
    const code = match[1];
    const $start = state.doc.resolve(start);
    if (code === recordValues) {
      // Alone in a paragraph it is every value, as a table; elsewhere the
      // checks explain why it cannot be used.
      const alone =
        $start.parent.type === paragraph &&
        $start.parentOffset === 0 &&
        end === $start.end() &&
        $start.parent.childCount === 1;
      if (schema !== bodySchema || !alone) return null;
      const before = $start.before();
      const tr = state.tr.replaceWith(before, before + $start.parent.nodeSize, [all_values.create(), paragraph.create()]);
      return tr.setSelection(TextSelection.create(tr.doc, before + 2));
    }
    return state.tr.replaceWith(start, end, schema.nodes.field.create({ code }));
  });

const ruleRule = new InputRule(/^---$/, (state, _match, start) => {
  const $start = state.doc.resolve(start);
  if ($start.parent.type !== paragraph || $start.parent.textContent !== '--') return null;
  const before = $start.before();
  const tr = state.tr.replaceWith(before, before + $start.parent.nodeSize, [rule.create(), paragraph.create()]);
  return tr.setSelection(TextSelection.create(tr.doc, before + rule.create().nodeSize + 1));
});

/* `# ` or `## ` at the start of a paragraph makes it a heading. */
const headingRule = (pattern: RegExp, level: 1 | 2) =>
  new InputRule(pattern, (state, _match, start, end) => {
    const $start = state.doc.resolve(start);
    if ($start.parent.type !== paragraph || $start.parentOffset !== 0) return null;
    return state.tr.delete(start, end).setBlockType(start, start, heading, { level });
  });

/* ------------------------------------------------------------- display -- */

class FieldView implements NodeView {
  dom: HTMLElement;
  constructor(node: Node, labels: Labels) {
    this.dom = document.createElement('span');
    this.dom.className = node.attrs.code.startsWith('record.') ? 'field field-record' : 'field';
    this.dom.dataset.code = node.attrs.code;
    this.dom.textContent = labels.field(node.attrs.code);
    this.dom.title = `{{ ${node.attrs.code} }}`;
  }
  stopEvent() {
    return false;
  }
}

/* Every value, as the document prints it: a two-column table. */
class AllValuesView implements NodeView {
  dom: HTMLElement;
  constructor(labels: Labels) {
    this.dom = document.createElement('div');
    this.dom.className = 'all-values';
    this.dom.dataset.allValues = '';
    const caption = document.createElement('div');
    caption.className = 'all-values-caption';
    caption.textContent = labels.allValues;
    const grid = document.createElement('div');
    grid.className = 'all-values-grid';
    for (let row = 0; row < 3; row += 1)
      for (const text of [labels.allValuesCode, labels.allValuesValue]) {
        const cell = document.createElement('span');
        cell.textContent = text;
        grid.append(cell);
      }
    this.dom.append(caption, grid);
  }
}

/* An empty editor shows its placeholder from CSS (`data-placeholder`), so
 * no extra node sits where the person types. */
const placeholder = (text: string) =>
  new Plugin({
    props: {
      attributes: (state): Record<string, string> => {
        const doc = state.doc;
        const empty = doc.isTextblock
          ? doc.content.size === 0
          : doc.childCount === 1 && doc.firstChild!.isTextblock && doc.firstChild!.content.size === 0;
        return empty ? { class: 'is-empty', 'data-placeholder': text } : {};
      },
    },
  });

/* -------------------------------------------------------------- editors -- */

export type EditorKind = 'body' | 'title';

export type EditorOptions = {
  kind: EditorKind;
  value: string;
  labels: Labels;
  editable: boolean;
  onChange: (text: string) => void;
  onState: (state: EditorState) => void;
  onFocus: () => void;
};

/* Tab moves to the next cell; in the last one it adds a row first. */
const nextCell: Command = (state, dispatch, view) => {
  if (!isInTable(state)) return false;
  if (goToNextCell(1)(state, dispatch)) return true;
  if (!dispatch || !view) return true;
  addRowAfter(state, dispatch);
  goToNextCell(1)(view.state, view.dispatch);
  return true;
};

/* Enter inside a table cell moves to the next cell instead of splitting it. */
const enterInTable: Command = (state, dispatch) => isInTable(state) && (goToNextCell(1)(state, dispatch) || true);

const plugins = (kind: EditorKind, labels: Labels) => {
  const schema = kind === 'body' ? bodySchema : titleSchema;
  const rules = [fieldRule(schema)];
  if (kind === 'body')
    rules.push(
      headingRule(/^##\s$/, 2),
      headingRule(/^#\s$/, 1),
      ruleRule,
    );
  const keys: Record<string, Command> = { 'Mod-z': undo, 'Shift-Mod-z': redo, 'Mod-y': redo };
  if (kind === 'body') {
    Object.assign(keys, {
      Tab: nextCell,
      'Shift-Tab': goToNextCell(-1),
      Enter: enterInTable,
      'Shift-Enter': ((state, dispatch) => {
        if (state.selection.$from.parent.type !== paragraph) return false;
        if (dispatch) dispatch(state.tr.replaceSelectionWith(hard_break.create()).scrollIntoView());
        return true;
      }) satisfies Command,
      'Mod-Alt-0': setParagraph,
      'Mod-Alt-1': setHeading(1),
      'Mod-Alt-2': setHeading(2),
    });
  } else {
    // A title is one line.
    Object.assign(keys, { Enter: () => true, 'Shift-Enter': () => true });
  }
  return [
    inputRules({ rules }),
    keymap(keys),
    keymap(baseKeymap),
    history(),
    ...(kind === 'body' ? [tableEditing(), tableShape] : []),
    placeholder(labels.placeholder),
  ];
};

export const createEditor = (place: HTMLElement, options: EditorOptions): EditorView => {
  const { kind, labels } = options;
  const doc = kind === 'body' ? parseBody(options.value) : parseTitle(options.value);
  const serialize = kind === 'body' ? serializeBody : serializeTitle;
  const state = EditorState.create({ doc, plugins: plugins(kind, labels) });
  let last = serialize(state.doc);
  const view: EditorView = new EditorView(place, {
    state,
    editable: () => options.editable,
    attributes: {
      class: `editor editor-${kind}`,
      role: 'textbox',
      'aria-label': labels.label,
      'aria-multiline': kind === 'body' ? 'true' : 'false',
      spellcheck: 'true',
    },
    nodeViews: {
      field: (node) => new FieldView(node, labels),
      ...(kind === 'body' ? { all_values: () => new AllValuesView(labels) } : {}),
    },
    transformPasted: (slice) => withFields(view.state.schema, slice),
    transformPastedText: kind === 'title' ? (text) => text.replace(/\s*\n\s*/g, ' ') : undefined,
    handleTextInput: (editorView, _from, _to, text) =>
      // A `|` would split a table cell in two when the body is read again.
      text.includes('|') && isInTable(editorView.state),
    handleDOMEvents: { focus: () => (options.onFocus(), false) },
    dispatchTransaction: (transaction: Transaction) => {
      const next = view.state.apply(transaction);
      view.updateState(next);
      options.onState(next);
      if (transaction.docChanged) {
        const text = serialize(next.doc);
        if (text !== last) {
          last = text;
          options.onChange(text);
        }
      }
    },
  });
  options.onState(view.state);
  return view;
};

export { redo, undo };
