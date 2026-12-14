/* The ProseMirror editors of the Templates application: a body editor and
 * a one-line title editor, the commands the toolbar runs, and the rules
 * that keep tables, columns and boxes in a shape the blocks can say. */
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
import { maximumSideBySide, maximumWidth, type Block } from '../templates';
import {
  bodySchema,
  fromBlocks,
  parseTitle,
  recordValues,
  serializeTitle,
  titleSchema,
  toBlocks,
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

const { paragraph, heading, table, table_row, table_header, table_cell, rule, all_values, hard_break, columns, column, box } =
  bodySchema.nodes;

/* The innermost node of `type` around the selection, and where it starts. */
const around = (state: EditorState, type: NodeType): { node: Node; pos: number } | null => {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1)
    if ($from.node(depth).type === type) return { node: $from.node(depth), pos: $from.before(depth) };
  return null;
};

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

/* Replaces the selection with a block, splitting the paragraph it is in,
 * where `allowed` says it may go. The cursor goes into the block when it
 * holds text (a table, columns, a box), or else after it, into a paragraph
 * added for it when nothing to type in follows. */
const insertBlock =
  (create: () => Node, allowed: (state: EditorState) => boolean = () => true): Command =>
  (state, dispatch) => {
    if (isInTable(state) || !state.selection.$from.parent.isTextblock || !allowed(state)) return false;
    if (!dispatch) return true;
    const node = create();
    const tr = state.tr.replaceSelectionWith(node, false);
    let at = -1;
    tr.doc.descendants((child, pos) => {
      if (at >= 0 || child === node) {
        if (at < 0) at = pos;
        return false;
      }
      return true;
    });
    if (at >= 0) {
      const after = at + node.nodeSize;
      if (!tr.doc.resolve(after).nodeAfter?.isTextblock) tr.insert(after, paragraph.create());
      tr.setSelection(node.isLeaf ? Selection.near(tr.doc.resolve(after)) : Selection.near(tr.doc.resolve(at + 1)));
    }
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

/* Two columns side by side; only on the page itself, not in columns or a
 * box. */
export const insertColumns = insertBlock(
  () => columns.create(null, [column.create(null, paragraph.create()), column.create(null, paragraph.create())]),
  (state) => state.selection.$from.depth === 1,
);

/* A framed box; anywhere but in another box. */
export const insertBox = insertBlock(
  () => box.create({ border: true, fill: false }, paragraph.create()),
  (state) => around(state, box) === null,
);

/* The columns around the selection: how many, and the width and place of
 * the column the selection is in. */
export const columnsAt = (state: EditorState) => {
  const found = around(state, columns);
  const current = around(state, column);
  if (!found || !current) return null;
  let index = 0;
  found.node.forEach((_child, offset, childIndex) => {
    if (found.pos + 1 + offset === current.pos) index = childIndex;
  });
  return { count: found.node.childCount, index, width: current.node.attrs.width as number, ...found, column: current };
};

export const addSideColumn: Command = (state, dispatch) => {
  const at = columnsAt(state);
  if (!at || at.count >= maximumSideBySide) return false;
  if (dispatch) {
    const after = at.column.pos + at.column.node.nodeSize;
    const tr = state.tr.insert(after, column.create(null, paragraph.create()));
    dispatch(tr.setSelection(Selection.near(tr.doc.resolve(after + 1))).scrollIntoView());
  }
  return true;
};

export const removeSideColumn: Command = (state, dispatch) => {
  const at = columnsAt(state);
  if (!at || at.count <= 2) return false;
  if (dispatch) dispatch(state.tr.delete(at.column.pos, at.column.pos + at.column.node.nodeSize).scrollIntoView());
  return true;
};

/* Makes the column the selection is in wider or narrower than the others. */
export const resizeColumn =
  (by: 1 | -1): Command =>
  (state, dispatch) => {
    const at = columnsAt(state);
    const width = (at?.width ?? 0) + by;
    if (!at || width < 1 || width > maximumWidth) return false;
    if (dispatch) dispatch(state.tr.setNodeMarkup(at.column.pos, undefined, { width }));
    return true;
  };

/* Takes the columns apart: their blocks follow one another again. */
export const removeColumns: Command = (state, dispatch) => {
  const at = columnsAt(state);
  if (!at) return false;
  if (dispatch) {
    const blocks: Node[] = [];
    at.node.forEach((child) => child.forEach((block) => blocks.push(block)));
    dispatch(state.tr.replaceWith(at.pos, at.pos + at.node.nodeSize, blocks).scrollIntoView());
  }
  return true;
};

/* The box around the selection, and how it looks. */
export const boxAt = (state: EditorState) => around(state, box);

export const toggleBox =
  (attribute: 'border' | 'fill'): Command =>
  (state, dispatch) => {
    const found = boxAt(state);
    if (!found) return false;
    if (dispatch)
      dispatch(state.tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, [attribute]: !found.node.attrs[attribute] }));
    return true;
  };

/* Takes the box away; what it held stays. */
export const removeBox: Command = (state, dispatch) => {
  const found = boxAt(state);
  if (!found) return false;
  if (dispatch) {
    const blocks: Node[] = [];
    found.node.forEach((block) => blocks.push(block));
    dispatch(state.tr.replaceWith(found.pos, found.pos + found.node.nodeSize, blocks).scrollIntoView());
  }
  return true;
};

export const addRow = addRowAfter;
export const removeRow = deleteRow;
export const removeColumn = deleteColumn;
export const removeTable = deleteTable;
export const addColumn: Command = (state, dispatch) =>
  isInTable(state) && selectedRect(state).map.width < maximumColumns && addColumnAfter(state, dispatch);

const tableAround = (state: EditorState) => around(state, table);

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
      if (node.type !== table) return node.type === columns || node.type === column || node.type === box;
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

/* A page, a column or a box always ends in a paragraph, so there is
 * somewhere to type after a table, columns or a box. */
const roomAfter = new Plugin({
  appendTransaction: (transactions, _old, state) => {
    if (!transactions.some((transaction) => transaction.docChanged)) return null;
    const ends: number[] = [];
    const visit = (node: Node, start: number) => {
      if (!node.lastChild?.isTextblock) ends.push(start + node.content.size);
      node.forEach((child, offset) => {
        if (child.type === columns) child.forEach((part, partOffset) => visit(part, start + offset + 1 + partOffset + 1));
        else if (child.type === box) visit(child, start + offset + 1);
      });
    };
    visit(state.doc, 0);
    if (ends.length === 0) return null;
    const tr = state.tr;
    for (const end of ends.sort((a, b) => b - a)) tr.insert(end, paragraph.create());
    return tr;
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

/* A body is edited as blocks, a title as text. */
export type EditorValue = string | Block[];

export type EditorOptions = {
  kind: EditorKind;
  value: EditorValue;
  labels: Labels;
  editable: boolean;
  onChange: (value: EditorValue) => void;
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
    ...(kind === 'body' ? [tableEditing(), tableShape, roomAfter] : []),
    placeholder(labels.placeholder),
  ];
};

export const createEditor = (place: HTMLElement, options: EditorOptions): EditorView => {
  const { kind, labels } = options;
  const doc = kind === 'body' ? fromBlocks(options.value as Block[]) : parseTitle(options.value as string);
  const valueOf = (doc: Node): EditorValue => (kind === 'body' ? toBlocks(doc) : serializeTitle(doc));
  const keyOf = (value: EditorValue) => (typeof value === 'string' ? value : JSON.stringify(value));
  const state = EditorState.create({ doc, plugins: plugins(kind, labels) });
  let last = keyOf(valueOf(state.doc));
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
    handleDOMEvents: { focus: () => (options.onFocus(), false) },
    dispatchTransaction: (transaction: Transaction) => {
      const next = view.state.apply(transaction);
      view.updateState(next);
      options.onState(next);
      if (transaction.docChanged) {
        const value = valueOf(next.doc);
        const key = keyOf(value);
        if (key !== last) {
          last = key;
          options.onChange(value);
        }
      }
    },
  });
  options.onState(view.state);
  return view;
};

export { redo, undo };
