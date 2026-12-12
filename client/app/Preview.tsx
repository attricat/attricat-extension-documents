/* The page a template prints for one record: the editor's document with
 * each field replaced by the record's value, as server/core/src/render.rs
 * fills it. A field without a value prints `-` in the body and nothing in
 * the title; a title that comes out empty prints the record's ID. */
import type { Node } from 'prosemirror-model';
import type { JSX } from 'preact';
import { parseBody, parseTitle } from './document';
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

const inline = (nodes: Node[], fill: Fill, empty: string): JSX.Element[] =>
  nodes.map((node, index) => {
    if (node.type.name === 'hard_break') return <br key={index} />;
    if (node.type.name !== 'field') return <span key={index}>{node.text}</span>;
    const code = node.attrs.code as string;
    if (code === 'record.fingerprint')
      return (
        <span class="preview-stand-in" key={index}>
          {fill.fingerprint}
        </span>
      );
    const text = fieldText(code, fill);
    if (text === null) {
      fill.missing.add(code);
      return (
        <span class="preview-missing" key={index} title={`{{ ${code} }}`}>
          {empty}
        </span>
      );
    }
    return <span key={index}>{text}</span>;
  });

const block = (node: Node, index: number, fill: Fill, allValuesEmpty: string): JSX.Element | null => {
  switch (node.type.name) {
    case 'heading': {
      const Tag = node.attrs.level === 2 ? 'h3' : 'h2';
      return <Tag key={index}>{inline(children(node), fill, placeholder)}</Tag>;
    }
    case 'rule':
      return <hr key={index} />;
    case 'all_values': {
      const rows = [...fill.sample.values];
      if (rows.length === 0) return <p key={index}>{allValuesEmpty}</p>;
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
            {children(node).map((row, rowIndex) => (
              <tr key={rowIndex}>
                {children(row).map((cell, cellIndex) => {
                  const Cell = cell.type.name === 'table_header' ? 'th' : 'td';
                  return (
                    <Cell key={cellIndex} style={{ textAlign: cell.attrs.align }}>
                      {inline(children(cell), fill, placeholder)}
                    </Cell>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      );
    default:
      return node.content.size > 0 ? <p key={index}>{inline(children(node), fill, placeholder)}</p> : null;
  }
};

type Props = {
  title: string;
  body: string;
  sample: Sample;
  pageSize: string;
  fingerprint: string;
  label: string;
  /* The note under the page naming the fields the record has no value for. */
  missingNote: (codes: string) => string;
};

export const Preview = ({ title, body, sample, pageSize, fingerprint, label, missingNote }: Props) => {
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
  const blocks = children(parseBody(body)).map((node, index) => block(node, index, fill, placeholder));
  const missing = [...fill.missing].sort();
  return (
    <>
      <div aria-label={label} class={`page page-${pageSize} preview`} role="document">
        <div class="editor editor-title">{titleText || sample.id}</div>
        <hr class="page-title-rule" />
        <div class="editor editor-body">{blocks}</div>
      </div>
      {missing.length > 0 && <p class="below-page muted small">{missingNote(missing.join(', '))}</p>}
    </>
  );
};
