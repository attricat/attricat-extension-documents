/* Every text the native UI shows, in English and Polish. The viewer's
 * language comes from Attricat (`useLocale`); anything but Polish reads
 * English. */
import { useFormatLocale, useLocale } from '@attricat/extension';
import type { Problem } from './templates';

/* Picks the Polish plural form: 1 rekord, 2 rekordy, 5 rekordów. */
const polishPlural = (count: number, one: string, few: string, many: string) => {
  const tens = count % 100;
  const units = count % 10;
  if (count === 1) return one;
  return units >= 2 && units <= 4 && !(tens >= 12 && tens <= 14) ? few : many;
};

const where = { title: 'title', body: 'body' } as const;
const wherePolish = { title: 'tytule', body: 'treści' } as const;

const english = {
  records: (count: number) => `${count} ${count === 1 ? 'record' : 'records'}`,
  dialogIntro: (count: number) =>
    count === 1 ? 'Generates a PDF document from this record.' : `Generates PDF documents from ${count} records.`,
  closeHint: 'You can close this window: the run continues, and its files stay under Profile → Extension runs.',
  template: 'Template',
  output: 'Output',
  outputIndividual: 'A separate PDF for each record',
  outputZip: 'One ZIP archive of PDFs',
  outputCombined: 'One combined PDF',
  generate: 'Generate',
  generateAgain: 'Generate again',
  cancel: 'Cancel',
  starting: 'Starting…',
  startFailed: 'The documents could not be started. Try again.',
  statusFailed: 'The run could not be followed. Its files will be under Profile → Extension runs.',
  cancelFailed: 'The run could not be cancelled.',
  downloadFailed: 'This file is no longer available.',
  expired: 'These files have expired. Generate the documents again.',
  status: {
    queued: 'Waiting to start',
    running: 'Generating',
    paused: 'Paused',
    cancelling: 'Cancelling',
    cancelled: 'Cancelled',
    completed: 'Done',
    failed: 'Failed',
  } as Record<string, string>,
  progress: (completed: number, total: number) => `${completed} of ${total}`,
  outcome: (succeeded: number, failed: number, skipped: number) =>
    [
      `${succeeded} generated`,
      failed > 0 ? `${failed} failed` : '',
      skipped > 0 ? `${skipped} skipped` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  failedHint: 'The report lists why each record failed.',
  savedTo: (code: string) => `Each document is also saved to the record’s “${code}” field.`,
  notSaved: (code: string) =>
    `Documents are saved to the “${code}” field only when each record gets a separate PDF.`,
  download: (name: string) => `Download ${name}`,
  report: 'report',

  editorIntro:
    'A template is the text of a document. Wherever it has {{ attribute_code }}, the record’s value is printed.',
  usingBuiltins: 'These are the built-in templates. They apply until you save templates of your own.',
  templateToEdit: 'Template to edit',
  addTemplate: 'Add template',
  deleteTemplate: 'Delete template',
  restoreBuiltins: 'Restore built-in templates',
  newTemplateName: 'New template',
  newTemplateBody: '{{ record.values }}',
  limitReached: (count: number) => `An installation has at most ${count} templates.`,
  name: 'Name',
  id: 'ID',
  idHelp: 'Names the template in runs and in file names. Lowercase letters, digits, - and _.',
  pageSize: 'Page size',
  title: 'Title',
  titleHelp: 'One line at the top of each document. When it comes out empty, the record’s ID is printed.',
  attachTo: 'Save to file field',
  attachToHelp:
    'Optional: the code of a file field. Each record’s document is then saved there when separate PDFs are generated. Needs the extension’s optional permissions, and the person generating must be able to edit the record.',
  body: 'Body',
  reads: (codes: string) => `Reads: ${codes}`,
  readsNothing: 'This template reads no values by name.',
  syntaxTitle: 'What you can write',
  syntax: [
    '{{ attribute_code }} prints a value; {{ record.id }} the record’s ID.',
    '{{ record.values }} on a line of its own prints every saved value as a table.',
    '# Heading and ## Smaller heading start a section.',
    '--- draws a line across the page.',
    '| Field | Value | is a table row. Put |---|---:| under the first row to make it a header; ---: aligns a column right.',
  ],
  problem: (problem: Problem): string => {
    switch (problem.kind) {
      case 'id':
        return 'Use 1 to 32 lowercase letters, digits, - or _.';
      case 'duplicate_id':
        return 'Another template already has this ID.';
      case 'name':
        return 'Give the template a name of at most 60 characters.';
      case 'title_length':
        return 'The title is one line of at most 200 characters.';
      case 'body_length':
        return 'The body needs some text, at most 4000 characters.';
      case 'unclosed':
        return `A {{ in the ${where[problem.where]} is not closed with }}.`;
      case 'mark':
        return `{{ ${problem.name} }} in the ${where[problem.where]} is not an attribute code.`;
      case 'values_in_title':
        return '{{ record.values }} spans several lines; use it in the body.';
      case 'too_many_marks':
        return 'A template has at most 60 marks.';
      case 'too_many_columns':
        return 'A table has at most 8 columns.';
      case 'attach_to':
        return 'Enter a file field’s code: lowercase letters, digits, - or _.';
    }
  },
};

export type Texts = typeof english;

const polish: Texts = {
  records: (count) => `${count} ${polishPlural(count, 'rekord', 'rekordy', 'rekordów')}`,
  dialogIntro: (count) =>
    count === 1
      ? 'Generuje dokument PDF z tego rekordu.'
      : `Generuje dokumenty PDF z ${count} ${polishPlural(count, 'rekordu', 'rekordów', 'rekordów')}.`,
  closeHint:
    'Możesz zamknąć to okno: generowanie trwa dalej, a pliki znajdziesz w Profil → Uruchomienia rozszerzeń.',
  template: 'Szablon',
  output: 'Wynik',
  outputIndividual: 'Osobny PDF dla każdego rekordu',
  outputZip: 'Jedno archiwum ZIP z plikami PDF',
  outputCombined: 'Jeden połączony PDF',
  generate: 'Generuj',
  generateAgain: 'Generuj ponownie',
  cancel: 'Anuluj',
  starting: 'Uruchamianie…',
  startFailed: 'Nie udało się rozpocząć generowania. Spróbuj ponownie.',
  statusFailed: 'Nie udało się śledzić generowania. Pliki znajdziesz w Profil → Uruchomienia rozszerzeń.',
  cancelFailed: 'Nie udało się anulować generowania.',
  downloadFailed: 'Ten plik nie jest już dostępny.',
  expired: 'Te pliki wygasły. Wygeneruj dokumenty ponownie.',
  status: {
    queued: 'Czeka na rozpoczęcie',
    running: 'Generowanie',
    paused: 'Wstrzymane',
    cancelling: 'Anulowanie',
    cancelled: 'Anulowane',
    completed: 'Gotowe',
    failed: 'Nie powiodło się',
  },
  progress: (completed, total) => `${completed} z ${total}`,
  outcome: (succeeded, failed, skipped) =>
    [
      `wygenerowano: ${succeeded}`,
      failed > 0 ? `nieudane: ${failed}` : '',
      skipped > 0 ? `pominięte: ${skipped}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  failedHint: 'Raport podaje przyczynę dla każdego nieudanego rekordu.',
  savedTo: (code) => `Każdy dokument zostanie też zapisany w polu „${code}” rekordu.`,
  notSaved: (code) => `Dokumenty są zapisywane w polu „${code}” tylko wtedy, gdy każdy rekord dostaje osobny PDF.`,
  download: (name) => `Pobierz ${name}`,
  report: 'raport',

  editorIntro:
    'Szablon to tekst dokumentu. W miejscu {{ kod_atrybutu }} drukowana jest wartość z rekordu.',
  usingBuiltins: 'To szablony wbudowane. Obowiązują, dopóki nie zapiszesz własnych.',
  templateToEdit: 'Edytowany szablon',
  addTemplate: 'Dodaj szablon',
  deleteTemplate: 'Usuń szablon',
  restoreBuiltins: 'Przywróć szablony wbudowane',
  newTemplateName: 'Nowy szablon',
  newTemplateBody: '{{ record.values }}',
  limitReached: (count) => `Instalacja może mieć najwyżej ${count} szablonów.`,
  name: 'Nazwa',
  id: 'Identyfikator',
  idHelp: 'Nazywa szablon w uruchomieniach i nazwach plików. Małe litery, cyfry, - oraz _.',
  pageSize: 'Format strony',
  title: 'Tytuł',
  titleHelp: 'Jedna linia na górze każdego dokumentu. Gdy jest pusta, drukowany jest identyfikator rekordu.',
  attachTo: 'Zapisz w polu plikowym',
  attachToHelp:
    'Opcjonalnie: kod pola plikowego. Dokument każdego rekordu jest tam zapisywany, gdy generowane są osobne pliki PDF. Wymaga opcjonalnych uprawnień rozszerzenia, a osoba generująca musi móc edytować rekord.',
  body: 'Treść',
  reads: (codes) => `Odczytuje: ${codes}`,
  readsNothing: 'Ten szablon nie odczytuje żadnej wartości po nazwie.',
  syntaxTitle: 'Co można wpisać',
  syntax: [
    '{{ kod_atrybutu }} drukuje wartość; {{ record.id }} identyfikator rekordu.',
    '{{ record.values }} w osobnej linii drukuje wszystkie zapisane wartości jako tabelę.',
    '# Nagłówek i ## Mniejszy nagłówek rozpoczynają sekcję.',
    '--- rysuje linię w poprzek strony.',
    '| Pole | Wartość | to wiersz tabeli. Wpisz |---|---:| pod pierwszym wierszem, aby był nagłówkiem; ---: wyrównuje kolumnę do prawej.',
  ],
  problem: (problem) => {
    switch (problem.kind) {
      case 'id':
        return 'Użyj od 1 do 32 małych liter, cyfr, - lub _.';
      case 'duplicate_id':
        return 'Inny szablon ma już ten identyfikator.';
      case 'name':
        return 'Nadaj szablonowi nazwę o długości do 60 znaków.';
      case 'title_length':
        return 'Tytuł to jedna linia o długości do 200 znaków.';
      case 'body_length':
        return 'Treść nie może być pusta ani dłuższa niż 4000 znaków.';
      case 'unclosed':
        return `Znacznik {{ w ${wherePolish[problem.where]} nie jest zamknięty przez }}.`;
      case 'mark':
        return `{{ ${problem.name} }} w ${wherePolish[problem.where]} nie jest kodem atrybutu.`;
      case 'values_in_title':
        return '{{ record.values }} zajmuje kilka linii; użyj go w treści.';
      case 'too_many_marks':
        return 'Szablon może mieć najwyżej 60 znaczników.';
      case 'too_many_columns':
        return 'Tabela może mieć najwyżej 8 kolumn.';
      case 'attach_to':
        return 'Wpisz kod pola plikowego: małe litery, cyfry, - lub _.';
    }
  },
};

const isPolish = (locale: string) => locale.toLowerCase().startsWith('pl');

export const textsFor = (locale: string): Texts => (isPolish(locale) ? polish : english);

/* The viewer's texts. */
export const useTexts = () => {
  const locale = useLocale();
  // Numbers follow the viewer's number format, which need not be their language's.
  return { texts: textsFor(locale), locale, formatLocale: useFormatLocale() };
};
