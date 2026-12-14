# Documents for Attricat

PDF documents from records. Write a template once in the **Document
templates** application, as the page it should print, then generate a
datasheet, a summary or a price sheet for one record or for a selection:
a PDF per record, a ZIP archive of them, or one combined PDF.

Wherever a template has a field, the record's saved value is printed, in the
context the documents are generated in. Text in any language the bundled
IBM Plex fonts cover (Latin including Central European, Cyrillic, Greek)
prints correctly and can be copied and searched. The interface is in English
and Polish and follows each person's language.

## Install

1. Build the archive with `just pack` (or take one from a release).
2. In Attricat, open **Manage → Extensions → Upload archive** and choose
   `dist/attricat-documents-<version>.tar.zst`.
3. Grant the permissions it asks for and enable it.

It needs Attricat 1.44.0 or newer (extension host API 1.6), and makes no
network requests. Documents 0.4.0 runs on host API 1.5, without field
suggestions from a blueprint, and 0.3.0 on host API 1.4, without the record
picker either.

| Permission | Why |
| --- | --- |
| `attricat.read` | Read the values of the records a person selected. A run is also limited to what that person may read. |
| `attricat.annotations.write` | Tag each record a document was generated for, and note which document. |
| `artifacts.write` | Store the generated files. |
| `storage.extension` | Keep the templates the Document templates application saves. |
| `client.records.pick` | Let the Document templates application ask you to choose a record to preview, in Attricat's own record picker. It learns only the record you chose. |
| `client.blueprints.pick` | Let the Document templates application ask you which blueprint's templates to write, in Attricat's own blueprint picker. It learns only the blueprint you chose. |
| `client.operations.start`, `client.operations.read`, `client.operations.cancel` | Start a run from the dialog, follow it, download its files and cancel it. |
| `client.action_dialog`, `client.record_action`, `client.explorer_row_action`, `client.explorer_bulk_action` | Show the actions and the dialog. |
| `attricat.write`, `artifacts.read` (optional) | Save each generated document to a file field of its record. Grant them only if a template does that. |

## Show the actions on a blueprint

The actions appear only on blueprints whose views list them:

```yaml
views:
  detail:
    type: stack
    extensions:
      - attricat-documents/generate-record-document       # a record's actions
  table:
    type: table
    extensions:
      - attricat-documents/generate-row-document          # each row's menu
      - attricat-documents/generate-selection-documents   # a selection of up to 50
```

**Generate document…** opens a dialog to choose the template and, for a
selection, the output. The run continues when the dialog is closed; its
files stay under **Profile → Extension runs** for 30 days.

## Templates

Each blueprint has its own templates. **Generate document…** offers a record
only its blueprint's templates, and a run can use no others.

Templates are written in the **Document templates** application. Attricat
links it in the sidebar, in the extension group; a workspace administrator
can promote it into the main navigation. It shows one blueprint's templates
at a time. The first visit asks for a blueprint in Attricat's own blueprint
picker; later visits open the one last open in that browser. Switch
with **Blueprint** at the top, or **Other blueprint…** for one that has no
templates yet. The application lists the blueprint's templates on the left
and shows the one being edited as the page it prints:

- Type text, and choose **Heading** or **Subheading** for a section title.
  `# ` and `## ` at the start of a line do the same, and `---` draws a line.
  Enter starts a new paragraph, Shift+Enter a new line in the same one.
- **Insert field** prints a record's value. Pick one of the blueprint's
  fields, shown by name, **Record ID** or **Fingerprint**, or type an
  attribute code. Typing `{{ price }}` in the
  text inserts the field too. Fields that don't print, such as files and
  linked records, are shown but can't be inserted. Below the page, the
  template's fields that the blueprint doesn't have are named.
- **Table** adds a table with a header row. Tab moves to the next cell and
  adds a row at the end; the table tools add and remove rows and columns and
  align a column. Columns can be aligned when the table has a header row.
- **All values** prints every saved value of the record as a table.
- **Columns** puts two columns side by side, each with its own headings,
  text, tables and boxes. The column tools add a third, remove one, make the
  one you're in wider or narrower than the others, or take the columns apart
  again. Columns go on the page itself, not inside other columns or a box.
- **Box** frames what you put in it. The box tools turn its border and its
  grey background on and off, or remove the box and keep what it holds. A
  box can go in a column, but not in another box.

**Preview** shows the document a record gets. Click **Choose a record…** and
pick one of the blueprint's records in Attricat's record picker, or paste a
record's ID or the link to its page. The template is then filled in with its values, unsaved changes
included. It prints values as a run in the default context does. The picker
and the read both run as the person previewing, so it shows only records they
may read. Records previewed during the visit stay a click away.

A template also has a name, an ID (used in file names: `datasheet-1.pdf`,
`datasheet.zip`), a page size (A4 or Letter) and a one-line title, which can
hold fields too. A blueprint has up to 12 templates; a template's ID is
unique among its blueprint's. A template holds up to 8,000 characters of
text, 300 blocks and 100 fields.

Anyone who can read records can open the application. Saving or deleting a
template needs permission to edit records across the workspace, because
Attricat lets only such people change an extension's storage. If someone
else saved the same template meanwhile, saving fails instead of overwriting
their version; reload to see it.

Until a blueprint has a template, the built-in **Summary sheet** (every saved
value) and **Datasheet** apply to its records. Saving its first template
keeps the ones that applied, and deleting its last one brings them back. A
run uses its template as it was when the run started.

Templates saved by Documents 0.5.0 or earlier belong to no blueprint. They
apply, in place of the built-in ones, to every blueprint that has no
templates of its own yet. Open a blueprint in the application and save a
template there to copy them all to that blueprint, where they can be changed
without affecting the others.

### Keep the document on the record

A template can name a file field of its blueprint (**Save to file field**,
which suggests them). When separate
PDFs are generated, each record's document is then also saved to that field
of the record, in the context the run was started in, named after the
document's title. A field that holds one file gets the new document in place
of the old one; a field that holds several gets it added.
Generating an unchanged document again adds nothing.

This needs Attricat 1.42.0 or newer, the two optional permissions above, a
field that accepts PDF files, and a person who may edit the record, since the
file is saved as them. A document that cannot be saved is still generated and
downloadable; the record counts as failed, with the reason on the run page
and in `report.json`. ZIP and combined output save nothing to records.

### Fields

| A field | Prints |
| --- | --- |
| an attribute code, `{{ attribute_code }}` | The record's saved value, resolved in the run's context with context fallback. `-` in the body when the record has none. |
| **Record ID**, `{{ record.id }}` | The record's ID. |
| **Fingerprint**, `{{ record.fingerprint }}` | The first 16 hex digits of a SHA-256 over what was captured from the record. |

The application saves a template's content as blocks (headings, paragraphs,
lines, tables, all values, columns and boxes) in the extension's storage.
Templates saved by Documents 0.6.0 or earlier were saved as text, with
`# Heading`, `---`, `| table | rows |` and `{{ record.values }}` lines; they
print as before, and are saved as blocks the next time someone saves them.

A title that comes out empty prints the record's ID. A long document
continues on more pages; each has the template's name and `page / pages` at
the foot.

### How values print

Numbers follow the number format of the person who started the run:
`1234567.5` prints as `1 234 567,5` for a Polish reader and `1,234,567.5`
for an English one. They are never rounded. Yes/no values print as words,
and a list as its items separated by commas. Text and numbers print; files,
relationships and JSON values do not, and a value longer than 2,000
characters is cut there.

A record that has none of the values a template names fails, with the reason
on the run page; the rest of the run continues. `report.json` lists every
record's result, including the attribute codes it had no value for.

## What a run leaves on a record

Each record a document was generated for gets the tag
`attricat-documents:document-generated` and, in the extension's metadata,
`last_document`: the template, output, run, file and fingerprint, and
`file_id` when the document was saved to a file field. A blueprint
can offer an action only to records with or without the tag
(`when.has_tags`, `when.missing_tags`).

## Limits

- Up to 50 records in a run.
- Documents are set in IBM Plex Sans, which covers Latin (including Central
  European), Cyrillic and Greek. A character it lacks prints as an empty
  box.
- Images and values of linked records cannot be printed yet.

## Develop

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-tools --locked
pnpm install

just check   # fmt, clippy, Rust and UI tests
just pack    # dist/attricat-documents-<version>.tar.zst
cargo run -p attricat-documents-core --example sample -- sample.pdf datasheet
cargo run -p attricat-documents-core --example sample -- combined.pdf datasheet 3
```

| Part | Where |
| --- | --- |
| Templates and their blocks, value formatting, setting documents with Typst, merging records' PDFs into a combined one, and the ZIP writer: host-independent, tested natively | `server/core` |
| The `generate-documents` operation on `attricat:host@1.4.0` | `server/component` |
| The generate dialog (native UI), where templates are kept, and the texts in English and Polish | `client` |
| The Document templates application (Frame UI, Preact and ProseMirror): the editor's schema and its conversion to and from blocks (and from 0.6.0's text) are in `document.ts`, the preview's value formatting in `sample.ts`, field suggestions in `suggestions.ts` | `client/app` |
| The built-in templates, read by both the server and the UI | `templates/builtins.json` |
| Browser and API checks against a running Attricat | `e2e/verify.mjs` |

Documents are set with [Typst](https://github.com/typst/typst), compiled
into the server component (`server/core/src/render.rs`). A template's
blocks become Typst markup in which every piece of text, the template's and
the record's, is a string literal, so no value can change the layout. Typst
sets each record on its own: a combined PDF is written a record per batch by
copying each record's pages into it (`server/core/src/merge.rs`), since
fifty records in one Typst run don't fit the host's 32 MiB and fuel limits.
The fonts, IBM Plex Sans Regular and SemiBold under the SIL Open Font
License, are in `server/core/fonts`. The component is about 25 MB, within
the host's 32 MiB limit.

The template checks exist twice: `server/core/src/template.rs` decides, and
`client/templates.ts` repeats them so the editor can point at a mistake while
someone types. Likewise, `client/app/document.ts` reads 0.6.0's text the
way `template::blocks` parses it, `client/app/Preview.tsx` draws blocks as
`render.rs` sets them, and `client/library.ts` picks templates
the way `template::resolve` does, and `client/app/sample.ts` prints values
the way `server/core/src/format.rs` and the operation's `scalar_text` do, and `client/app/suggestions.ts` offers the value types `scalar_text` prints. Change them together.

`pnpm run build` builds both client bundles: `dist/ui.js`, the native
Worker, and `dist/app.js`, the application's frame module
(`vite.app.config.ts`).

### Test against a running Attricat

Unit tests are not sufficient. With a development server running and a
signed-in owner's session file:

```sh
ATTRICAT_URL=http://127.0.0.1:<web-port> ATTRICAT_SESSION_FILE=.session \
  ATTRICAT_ARCHIVE=dist/attricat-documents-0.7.1.tar.zst just e2e
```

## License

MIT. See [LICENSE](LICENSE). The embedded IBM Plex fonts are licensed under
the SIL Open Font License.
