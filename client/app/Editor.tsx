/* A ProseMirror editor inside the Preact tree. It is created once from its
 * first props and owns its DOM; give it a new `key` to start it again with
 * another value. */
import type { EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { useEffect, useRef } from 'preact/hooks';
import { createEditor, type EditorKind, type EditorValue, type Labels } from './editing';

type Props = {
  kind: EditorKind;
  value: EditorValue;
  labels: Labels;
  onChange: (value: EditorValue) => void;
  onState?: (state: EditorState) => void;
  onFocus?: () => void;
  onView?: (view: EditorView | null) => void;
};

export const Editor = ({ kind, value, labels, onChange, onState, onFocus, onView }: Props) => {
  const place = useRef<HTMLDivElement>(null);
  const latest = useRef({ onChange, onState, onFocus });
  latest.current = { onChange, onState, onFocus };
  useEffect(() => {
    const view = createEditor(place.current!, {
      kind,
      value,
      labels,
      editable: true,
      onChange: (value) => latest.current.onChange(value),
      onState: (state) => latest.current.onState?.(state),
      onFocus: () => latest.current.onFocus?.(),
    });
    onView?.(view);
    return () => {
      onView?.(null);
      view.destroy();
    };
  }, []);
  return <div class={`editor-place editor-place-${kind}`} ref={place} />;
};
