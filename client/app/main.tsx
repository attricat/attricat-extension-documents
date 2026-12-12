/* The Templates application's frame: Attricat imports this module into a
 * sandboxed frame at /extensions/attricat-documents/templates-app and calls
 * `mount`. It follows the host's color mode and the viewer's language
 * while it stays mounted. */
import { applyCssVariables, watchColorMode } from '@attricat/frame-theme';
import { render } from 'preact';
import { App, type FrameAttricat } from './App';
import { css } from './styles';

const LOCALE_CHANGED = 'attricat:locale-changed.v1';

export function mount(root: HTMLElement, attricat: FrameAttricat) {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  const stop = watchColorMode(root, attricat, (mode) => applyCssVariables(document.documentElement, mode));
  const draw = () => render(<App attricat={attricat} language={attricat.locale?.language ?? 'en'} />, root);
  root.addEventListener(LOCALE_CHANGED, draw);
  draw();
  return () => {
    stop();
    root.removeEventListener(LOCALE_CHANGED, draw);
    render(null, root);
    style.remove();
  };
}
