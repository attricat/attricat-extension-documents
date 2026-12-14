/* The page a template prints for one record: the template's blocks with
 * each field replaced by the record's value, as server/core/src/render.rs
 * fills them. A field without a value prints `-` in the body and nothing in
 * the title; a title that comes out empty prints the record's ID. */
import type { Node } from 'prosemirror-model';
import type { JSX } from 'preact';
import type { Block, Line } from '../templates';
import { parseTitle } from './document';
import type { Sample } from './sample';

const placeholder = '-';

type Fill = {
  sample: Sample;
  fingerprint: string;
  missing: Set<string>;
};

const children = (node: Node): Node[] => {
  const list: Node[] = [];
  node.forEach((child) => list.push(child));
  return list;
};

/* A field's text, or null when the record has no value for it. */
const fieldText = (code: string, fill: Fill): string | null => {
  if (code === 'record.id') return fill.sample.id;
  if (code === 'record.fingerprint') return null;
  return fill.sample.values.get(code) ?? null;
};

const line = (parts: Line, fill: Fill): JSX.Element[] =>
  parts.map((part, index) => {
    if (part.type === 'text') return <span key={index}>{part.text}</span>;
    const code = part.code;
    if (code === 'record.fingerprint')
      return (
        <span class="preview-stand-in" key={index}>
          {fill.fingerprint}
        </span>
      );
    if (code === 'record.values')
      return (
        <span key={index}>
          {[...fill.sample.values].map(([name, value], row) => (
            <span key={name}>
              {row > 0 && <br />}
              {name}: {value}
            </span>
          ))}
        </span>
      );
    const text = fieldText(code, fill);
    if (text === null) {
      fill.missing.add(code);
      return (
        <span class="preview-missing" key={index} title={`{{ ${code} }}`}>
          {placeholder}
        </span>
      );
    }
    return <span key={index}>{text}</span>;
  });

const blocks = (list: Block[], fill: Fill): (JSX.Element | null)[] => list.map((item, index) => block(item, index, fill));

const block = (item: Block, index: number, fill: Fill): JSX.Element | null => {
  switch (item.type) {
    case 'heading': {
      const Tag = item.level === 2 ? 'h3' : 'h2';
      return item.text.length > 0 ? <Tag key={index}>{line(item.text, fill)}</Tag> : null;
    }
    case 'rule':
      return <hr key={index} />;
    case 'values': {
      const rows = [...fill.sample.values];
      if (rows.length === 0) return <p key={index}>{placeholder}</p>;
      return (
        <table class="preview-all-values" key={index}>
          <colgroup>
            <col style="width: 40%" />
            <col style="width: 60%" />
          </colgroup>
          <tbody>
            {rows.map(([code, value]) => (
              <tr key={code}>
                <td>{code}</td>
                <td>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    }
    case 'table':
      return (
        <table key={index}>
          <tbody>
            {item.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, cellIndex) => {
                  const Cell = item.header && rowIndex === 0 ? 'th' : 'td';
                  return (
                    <Cell key={cellIndex} style={{ textAlign: item.aligns[cellIndex] ?? 'left' }}>
                      {line(cell, fill)}
                    </Cell>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case 'columns':
      return (
        <div class="layout-columns" key={index}>
          {item.columns.map((column, columnIndex) => (
            <div class="layout-column" key={columnIndex} style={{ flexGrow: item.widths[columnIndex] ?? 1 }}>
              {blocks(column, fill)}
            </div>
          ))}
        </div>
      );
    case 'box':
      return (
        <div
          class={`layout-box${item.border ? ' layout-box-border' : ''}${item.fill ? ' layout-box-fill' : ''}`}
          key={index}
        >
          {blocks(item.content, fill)}
        </div>
      );
    default:
      if (item.lines.every((parts) => parts.length === 0)) return <div class="preview-gap" key={index} />;
      return (
        <p key={index}>
          {item.lines.map((parts, lineIndex) => (
            <span key={lineIndex}>
              {lineIndex > 0 && <br />}
              {line(parts, fill)}
            </span>
          ))}
        </p>
      );
  }
};

type Props = {
  title: string;
  content: Block[];
  sample: Sample;
  pageSize: string;
  fingerprint: string;
  label: string;
  /* The note under the page naming the fields the record has no value for. */
  missingNote: (codes: string) => string;
};

export const Preview = ({ title, content, sample, pageSize, fingerprint, label, missingNote }: Props) => {
  const fill: Fill = { sample, fingerprint, missing: new Set() };
  const titleNodes = children(parseTitle(title));
  const titleText = titleNodes
    .map((node) =>
      node.type.name === 'field'
        ? node.attrs.code === 'record.fingerprint'
          ? fingerprint
          : (fieldText(node.attrs.code, fill) ?? (fill.missing.add(node.attrs.code), ''))
        : (node.text ?? ''),
    )
    .join('')
    .trim();
  const body = blocks(content, fill);
  const missing = [...fill.missing].sort();
  return (
    <>
      <div aria-label={label} class={`page page-${pageSize} preview`} role="document">
        <div class="editor editor-title">{titleText || sample.id}</div>
        <hr class="page-title-rule" />
        <div class="editor editor-body">{body}</div>
      </div>
      {missing.length > 0 && <p class="below-page muted small">{missingNote(missing.join(', '))}</p>}
    </>
  );
};
