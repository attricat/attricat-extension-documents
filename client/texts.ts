/* Every text the extension shows, in English and Polish: the native dialog
 * and the Templates application. The viewer's language comes from
 * Attricat; anything but Polish reads English. No SDK imports, so the
 * application's frame bundle can use it too. */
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
  closeHint: 'You can close this window. The run continues, and its files stay under Profile → Extension runs.',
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

  templatesFailed: 'The templates could not be loaded. Close the dialog and try again.',

  appTitle: 'Document templates',
  appIntro:
    '“Generate document…” prints a record with one of its blueprint’s templates. Write a template as it should look on the page, and insert fields where each record’s values go.',
  loading: 'Loading templates…',
  loadFailed: 'The templates could not be loaded. Opening them needs permission to read records.',
  retry: 'Try again',
  sourceBuiltin: (blueprint: string) =>
    `No templates are saved for ${blueprint} yet, so its records use the built-in ones. Saving a template here keeps the built-in ones too.`,
  sourceLegacy: (blueprint: string) =>
    `No templates are saved for ${blueprint} yet, so its records use the templates saved before each blueprint had its own. Saving a template here copies them all to ${blueprint}. Other blueprints keep using them until they have their own.`,
  blueprint: 'Blueprint',
  otherBlueprint: 'Other blueprint…',
  blueprintIntro:
    'Each blueprint has its own templates, and “Generate document…” offers a record only its blueprint’s. Choose the blueprint whose templates you want to write.',
  templateList: 'Templates',
  newTemplate: 'New template',
  newTemplateName: 'New template',
  duplicate: 'Duplicate',
  copyName: (name: string) => `${name} (copy)`,
  delete: 'Delete',
  confirmDelete: (name: string) => `Delete “${name}”? Documents can no longer be generated from it.`,
  keep: 'Keep',
  limitReached: (count: number) => `A blueprint has at most ${count} templates.`,
  settings: 'Template settings',
  name: 'Name',
  id: 'ID',
  idHelp: 'Names the template in runs and in file names. Lowercase letters, digits, - and _.',
  pageSize: 'Page size',
  attachTo: 'Save to file field',
  attachToHelp:
    'Optional: the code of a file field. Each record’s document is then saved there when separate PDFs are generated. Needs the extension’s optional permissions, and the person generating must be able to edit the record.',
  title: 'Title',
  titlePlaceholder: 'Document title. When it comes out empty, the record’s ID is printed.',
  body: 'Body',
  bodyPlaceholder: 'Write the document…',
  toolbar: 'Formatting',
  blockStyle: 'Text style',
  paragraph: 'Text',
  heading1: 'Heading',
  heading2: 'Subheading',
  insertField: 'Insert field',
  insertTable: 'Table',
  insertRule: 'Line',
  insertAllValues: 'All values',
  insertColumns: 'Columns',
  insertBox: 'Box',
  columnsWhere: 'Columns go on the page itself, not inside other columns or a box.',
  boxWhere: 'A box cannot go inside another box.',
  columnTools: 'Columns',
  addSideColumn: 'Add column',
  removeSideColumn: 'Remove this column',
  sideBySideLimit: (count: number) => `At most ${count} columns side by side.`,
  narrower: 'Narrower',
  wider: 'Wider',
  columnWidth: (width: number, most: number) => `Width ${width} of ${most}`,
  removeColumns: 'Remove columns',
  removeColumnsHint: 'Removes the columns. What they hold stays, one column after another.',
  boxTools: 'Box',
  boxBorder: 'Border',
  boxFill: 'Background',
  removeBox: 'Remove box',
  removeBoxHint: 'Removes the box. What it holds stays.',
  undo: 'Undo',
  redo: 'Redo',
  tableTools: 'Table',
  addRow: 'Add row',
  addColumn: 'Add column',
  deleteRow: 'Delete row',
  deleteColumn: 'Delete column',
  headerRow: 'Header row',
  alignLeft: 'Align left',
  alignCenter: 'Center',
  alignRight: 'Align right',
  alignNeedsHeader: 'Columns can be aligned in a table with a header row.',
  deleteTable: 'Delete table',
  fieldCode: 'Attribute code',
  fieldHelp: 'The code of the field to print, such as price. You can also type {{ price }} in the text.',
  fieldInvalid: 'Use lowercase letters, digits, - or _.',
  insert: 'Insert',
  close: 'Close',
  recordId: 'Record ID',
  fingerprint: 'Fingerprint',
  allValuesLabel: 'Every saved value of the record, as a table',
  allValuesCode: 'attribute_code',
  allValuesValue: 'value',
  save: 'Save',
  saving: 'Saving…',
  discard: 'Discard changes',
  saved: 'Saved.',
  deleted: 'Deleted.',
  unsaved: 'Unsaved changes',
  switchBlocked: 'Save or discard the changes to this template first.',
  saveFailed:
    'The template could not be saved. Saving templates needs permission to edit records across the workspace. If someone else changed it meanwhile, reload to see their version.',
  deleteFailed:
    'The template could not be deleted. Deleting templates needs permission to edit records across the workspace. If someone else changed it meanwhile, reload to see their version.',
  reload: 'Reload',
  characters: (used: number, most: number) => `${used} / ${most} characters`,
  reads: (codes: string) => `Reads: ${codes}`,
  readsNothing: 'This template reads no values by name.',
  suggestFrom: (blueprint: string) => `Fields of ${blueprint}`,
  chooseBlueprint: 'Choose a blueprint…',
  blueprintPickTitle: 'Write templates for a blueprint',
  blueprintFailed: 'The blueprint could not be read. Choose it again.',
  notPrinted: (reason: 'file' | 'relationship' | 'json'): string =>
    reason === 'file'
      ? 'Files don’t print in a document.'
      : reason === 'relationship'
        ? 'Linked records don’t print in a document yet.'
        : 'JSON values don’t print in a document.',
  notInBlueprint: (blueprint: string, codes: string) => `Not fields of ${blueprint}: ${codes}`,
  view: 'View',
  edit: 'Edit',
  preview: 'Preview',
  chooseRecord: 'Choose a record…',
  pickTitle: 'Choose a record to preview',
  pickFailed: 'The record picker could not be opened. Try again.',
  previewRecord: 'Or paste a record’s ID or link',
  previewRecordHelp:
    'The preview shows the record’s values in the default context, as a run there prints them, and includes unsaved changes.',
  show: 'Show',
  previewLoading: 'Reading…',
  previewInvalid: 'Paste a record ID, or a link to a record’s page.',
  previewFailed: 'The record could not be read. Check the ID, and that you may read the record.',
  previewEmpty: 'Choose a record to see the document this template makes from it.',
  previewLabel: 'Document preview',
  previewMissing: (codes: string) => `This record has no value for: ${codes}. The document prints - in their place.`,
  recentRecords: 'Records previewed',
  recordLabel: (blueprint: string, label: string | undefined, id: string) =>
    `${blueprint ? `${blueprint} · ` : ''}${label || id.slice(0, 8)}`,
  fingerprintStandIn: '(fingerprint)',
  shortcuts:
    'Shortcuts: # and space for a heading, ## for a subheading, --- for a line, Shift+Enter for a new line in the same paragraph, Tab to move between table cells.',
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
        return 'Write something for the page to print.';
      case 'text_length':
        return 'A template has at most 8000 characters of text.';
      case 'too_many_blocks':
        return 'A template has at most 300 blocks.';
      case 'layout':
        return 'Columns or boxes are nested in a way documents can’t print.';
      case 'unclosed':
        return `A {{ in the ${where[problem.where]} is not closed with }}.`;
      case 'mark':
        return `{{ ${problem.name} }} in the ${where[problem.where]} is not an attribute code.`;
      case 'values_in_title':
        return '{{ record.values }} spans several lines; use it in the body.';
      case 'too_many_marks':
        return 'A template has at most 100 fields.';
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
    'Możesz zamknąć to okno. Generowanie trwa dalej, a pliki znajdziesz w Profil → Uruchomienia rozszerzeń.',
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

  templatesFailed: 'Nie udało się wczytać szablonów. Zamknij okno i spróbuj ponownie.',

  appTitle: 'Szablony dokumentów',
  appIntro:
    '„Generuj dokument…” drukuje rekord według jednego z szablonów jego schematu. Napisz szablon tak, jak ma wyglądać na stronie, i wstaw pola tam, gdzie mają się znaleźć wartości rekordu.',
  loading: 'Wczytywanie szablonów…',
  loadFailed: 'Nie udało się wczytać szablonów. Ich otwarcie wymaga uprawnienia do odczytu rekordów.',
  retry: 'Spróbuj ponownie',
  sourceBuiltin: (blueprint) =>
    `Dla schematu ${blueprint} nie zapisano jeszcze szablonów, więc jego rekordy korzystają z wbudowanych. Zapisanie tu szablonu zachowuje też wbudowane.`,
  sourceLegacy: (blueprint) =>
    `Dla schematu ${blueprint} nie zapisano jeszcze szablonów, więc jego rekordy korzystają z szablonów zapisanych, zanim każdy schemat miał własne. Zapisanie tu szablonu kopiuje je wszystkie do schematu ${blueprint}. Inne schematy korzystają z nich, dopóki nie mają własnych.`,
  blueprint: 'Schemat',
  otherBlueprint: 'Inny schemat…',
  blueprintIntro:
    'Każdy schemat ma własne szablony, a „Generuj dokument…” proponuje rekordowi tylko szablony jego schematu. Wybierz schemat, którego szablony chcesz pisać.',
  templateList: 'Szablony',
  newTemplate: 'Nowy szablon',
  newTemplateName: 'Nowy szablon',
  duplicate: 'Duplikuj',
  copyName: (name) => `${name} (kopia)`,
  delete: 'Usuń',
  confirmDelete: (name) => `Usunąć „${name}”? Nie będzie można już z niego generować dokumentów.`,
  keep: 'Zostaw',
  limitReached: (count) => `Schemat może mieć najwyżej ${count} szablonów.`,
  settings: 'Ustawienia szablonu',
  name: 'Nazwa',
  id: 'Identyfikator',
  idHelp: 'Nazywa szablon w uruchomieniach i nazwach plików. Małe litery, cyfry, - oraz _.',
  pageSize: 'Format strony',
  attachTo: 'Zapisz w polu plikowym',
  attachToHelp:
    'Opcjonalnie: kod pola plikowego. Dokument każdego rekordu jest tam zapisywany, gdy generowane są osobne pliki PDF. Wymaga opcjonalnych uprawnień rozszerzenia, a osoba generująca musi móc edytować rekord.',
  title: 'Tytuł',
  titlePlaceholder: 'Tytuł dokumentu. Gdy jest pusty, drukowany jest identyfikator rekordu.',
  body: 'Treść',
  bodyPlaceholder: 'Napisz dokument…',
  toolbar: 'Formatowanie',
  blockStyle: 'Styl tekstu',
  paragraph: 'Tekst',
  heading1: 'Nagłówek',
  heading2: 'Podtytuł',
  insertField: 'Wstaw pole',
  insertTable: 'Tabela',
  insertRule: 'Linia',
  insertAllValues: 'Wszystkie wartości',
  insertColumns: 'Kolumny',
  insertBox: 'Ramka',
  columnsWhere: 'Kolumny wstawia się na samej stronie, nie w innych kolumnach ani w ramce.',
  boxWhere: 'Ramki nie można wstawić do innej ramki.',
  columnTools: 'Kolumny',
  addSideColumn: 'Dodaj kolumnę',
  removeSideColumn: 'Usuń tę kolumnę',
  sideBySideLimit: (count) => `Najwyżej ${count} kolumny obok siebie.`,
  narrower: 'Węższa',
  wider: 'Szersza',
  columnWidth: (width, most) => `Szerokość ${width} z ${most}`,
  removeColumns: 'Usuń kolumny',
  removeColumnsHint: 'Usuwa kolumny. Ich zawartość zostaje, kolumna po kolumnie.',
  boxTools: 'Ramka',
  boxBorder: 'Obramowanie',
  boxFill: 'Tło',
  removeBox: 'Usuń ramkę',
  removeBoxHint: 'Usuwa ramkę. Jej zawartość zostaje.',
  undo: 'Cofnij',
  redo: 'Ponów',
  tableTools: 'Tabela',
  addRow: 'Dodaj wiersz',
  addColumn: 'Dodaj kolumnę',
  deleteRow: 'Usuń wiersz',
  deleteColumn: 'Usuń kolumnę',
  headerRow: 'Wiersz nagłówka',
  alignLeft: 'Do lewej',
  alignCenter: 'Do środka',
  alignRight: 'Do prawej',
  alignNeedsHeader: 'Kolumny można wyrównać w tabeli z wierszem nagłówka.',
  deleteTable: 'Usuń tabelę',
  fieldCode: 'Kod atrybutu',
  fieldHelp: 'Kod pola do wydrukowania, np. price. Możesz też wpisać {{ price }} w tekście.',
  fieldInvalid: 'Użyj małych liter, cyfr, - lub _.',
  insert: 'Wstaw',
  close: 'Zamknij',
  recordId: 'ID rekordu',
  fingerprint: 'Odcisk',
  allValuesLabel: 'Wszystkie zapisane wartości rekordu, jako tabela',
  allValuesCode: 'kod_atrybutu',
  allValuesValue: 'wartość',
  save: 'Zapisz',
  saving: 'Zapisywanie…',
  discard: 'Odrzuć zmiany',
  saved: 'Zapisano.',
  deleted: 'Usunięto.',
  unsaved: 'Niezapisane zmiany',
  switchBlocked: 'Najpierw zapisz lub odrzuć zmiany w tym szablonie.',
  saveFailed:
    'Nie udało się zapisać szablonu. Zapisywanie szablonów wymaga uprawnienia do edycji rekordów w całym obszarze roboczym. Jeśli ktoś w międzyczasie go zmienił, wczytaj go ponownie.',
  deleteFailed:
    'Nie udało się usunąć szablonu. Usuwanie szablonów wymaga uprawnienia do edycji rekordów w całym obszarze roboczym. Jeśli ktoś w międzyczasie go zmienił, wczytaj go ponownie.',
  reload: 'Wczytaj ponownie',
  characters: (used, most) => `${used} / ${most} znaków`,
  reads: (codes) => `Odczytuje: ${codes}`,
  readsNothing: 'Ten szablon nie odczytuje żadnej wartości po nazwie.',
  suggestFrom: (blueprint) => `Pola schematu ${blueprint}`,
  chooseBlueprint: 'Wybierz schemat…',
  blueprintPickTitle: 'Pisz szablony dla schematu',
  blueprintFailed: 'Nie udało się odczytać schematu. Wybierz go ponownie.',
  notPrinted: (reason) =>
    reason === 'file'
      ? 'Pliki nie drukują się w dokumencie.'
      : reason === 'relationship'
        ? 'Powiązane rekordy nie drukują się jeszcze w dokumencie.'
        : 'Wartości JSON nie drukują się w dokumencie.',
  notInBlueprint: (blueprint, codes) => `Nie są polami schematu ${blueprint}: ${codes}`,
  view: 'Widok',
  edit: 'Edycja',
  preview: 'Podgląd',
  chooseRecord: 'Wybierz rekord…',
  pickTitle: 'Wybierz rekord do podglądu',
  pickFailed: 'Nie udało się otworzyć wyboru rekordu. Spróbuj ponownie.',
  previewRecord: 'Albo wklej identyfikator lub link rekordu',
  previewRecordHelp:
    'Podgląd pokazuje wartości rekordu w kontekście domyślnym, tak jak drukuje je generowanie w nim, i uwzględnia niezapisane zmiany.',
  show: 'Pokaż',
  previewLoading: 'Odczytywanie…',
  previewInvalid: 'Wklej identyfikator rekordu albo link do strony rekordu.',
  previewFailed: 'Nie udało się odczytać rekordu. Sprawdź identyfikator i czy możesz odczytać ten rekord.',
  previewEmpty: 'Wybierz rekord, aby zobaczyć dokument, który ten szablon z niego tworzy.',
  previewLabel: 'Podgląd dokumentu',
  previewMissing: (codes) => `Ten rekord nie ma wartości dla: ${codes}. W ich miejscu dokument drukuje -.`,
  recentRecords: 'Oglądane rekordy',
  recordLabel: (blueprint, label, id) => `${blueprint ? `${blueprint} · ` : ''}${label || id.slice(0, 8)}`,
  fingerprintStandIn: '(odcisk)',
  shortcuts:
    'Skróty: # i spacja to nagłówek, ## podtytuł, --- linia, Shift+Enter nowa linia w tym samym akapicie, Tab przechodzi między komórkami tabeli.',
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
        return 'Napisz coś, co strona ma wydrukować.';
      case 'text_length':
        return 'Szablon może mieć najwyżej 8000 znaków tekstu.';
      case 'too_many_blocks':
        return 'Szablon może mieć najwyżej 300 bloków.';
      case 'layout':
        return 'Kolumny lub ramki są zagnieżdżone w sposób, którego dokument nie wydrukuje.';
      case 'unclosed':
        return `Znacznik {{ w ${wherePolish[problem.where]} nie jest zamknięty przez }}.`;
      case 'mark':
        return `{{ ${problem.name} }} w ${wherePolish[problem.where]} nie jest kodem atrybutu.`;
      case 'values_in_title':
        return '{{ record.values }} zajmuje kilka linii; użyj go w treści.';
      case 'too_many_marks':
        return 'Szablon może mieć najwyżej 100 pól.';
      case 'too_many_columns':
        return 'Tabela może mieć najwyżej 8 kolumn.';
      case 'attach_to':
        return 'Wpisz kod pola plikowego: małe litery, cyfry, - lub _.';
    }
  },
};

const isPolish = (locale: string) => locale.toLowerCase().startsWith('pl');

export const textsFor = (locale: string): Texts => (isPolish(locale) ? polish : english);
