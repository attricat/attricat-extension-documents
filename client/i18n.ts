/* The viewer's texts in the native UI (see texts.ts). */
import { useFormatLocale, useLocale } from '@attricat/extension';
import { textsFor } from './texts';

export { textsFor };

export const useTexts = () => {
  const locale = useLocale();
  // Numbers follow the viewer's number format, which need not be their language's.
  return { texts: textsFor(locale), locale, formatLocale: useFormatLocale() };
};
