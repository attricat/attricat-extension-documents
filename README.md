# Documents for Attricat

PDF documents from records. Write a template once, then generate a
datasheet, a summary or a price sheet for one record or for a selection:
a PDF per record, a ZIP archive of them, or one combined PDF.

```text
{{ description }}

## Details

| Field | Value |
|---|---:|
| SKU | {{ sku }} |
| Price | {{ price }} |
```

Each `{{ attribute_code }}` is replaced with the record's saved value in the
context the documents are generated in. Text in any language the bundled
IBM Plex fonts cover (Latin including Central European, Cyrillic, Greek)
prints correctly and can be copied and searched. The interface is in English
and Polish and follows each person's language.

## Install

1. Build the archive with `just pack` (or take one from a release).
2. In Attricat, open **Manage → Extensions → Upload archive** and choose
   `dist/attricat-documents-<version>.tar.zst`.
3. Grant the permissions it asks for and enable it.

It needs Attricat with extension host API 1.4 or newer, and makes no network
requests.

| Permission | Why |
| --- | --- |
| `attricat.read` | Read the values of the records a person selected. A run is also limited to what that person may read. |
| `attricat.annotations.write` | Tag each record a document was generated for, and note which document. |
| `artifacts.write` | Store the generated files. |
| `configuration.read` | Read the templates. |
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

Templates are the extension's configuration: an administrator edits them on
the extension's **Configuration** tab, as a form or as JSON. Until templates
are saved there, the built-in **Summary sheet** (every saved value) and
**Datasheet** apply. An installation has up to 12 templates. A run uses the
templates as they were when it started.

A template has a name, an ID (used in file names: `datasheet-1.pdf`,
`datasheet.zip`), a page size (A4 or Letter), a one-line title and a body.

### Keep the document on the record

A template can name a file field (**Save to file field**, `attach_to` in
JSON). When separate PDFs are generated, each record's document is then also
saved to that field of the record, in the context the run was started in,
named after the document's title. A field that holds one file gets the new
document in place of the old one; a field that holds several gets it added.
Generating an unchanged document again adds nothing.

This needs an Attricat release after 1.41.2, the two optional permissions above, a
field that accepts PDF files, and a person who may edit the record: the file
is saved as them. A document that cannot be saved is still generated and
downloadable; the record counts as failed, with the reason on the run page
and in `report.json`. ZIP and combined output save nothing to records.

| In the title or body | Prints |
| --- | --- |
| `{{ attribute_code }}` | The record's saved value, resolved in the run's context with context fallback. `-` in the body when the record has none. |
| `{{ record.id }}` | The record's ID. |
| `{{ record.fingerprint }}` | The first 16 hex digits of a SHA-256 over what was captured from the record. |

| A body line | Becomes |
| --- | --- |
| `# Heading`, `## Smaller heading` | A section heading. |
| `---` | A line across the page. |
| `\| Field \| Value \|` | A table row; cells wrap, and a table continues on the next page with its header repeated. |
| `\|---\|---:\|` under the first row | Makes that row the header. `---:` aligns a column right, `:---:` centres it. |
| `{{ record.values }}` alone | Every saved value, as a table of attribute codes and values. |
| an empty line | A gap. |
| anything else | A paragraph; each line of the template starts a new line. |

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
- Text is set left to right without kerning or complex-script shaping, so
  Arabic, Hebrew and Indic scripts do not render correctly. A character the
  fonts lack prints as `?`.
- Images and values of linked records cannot be printed yet.

## Develop

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-tools --locked
pnpm install

just check   # fmt, clippy, Rust and UI tests
just pack    # dist/attricat-documents-<version>.tar.zst
cargo run -p attricat-documents-core --example sample -- sample.pdf datasheet
```

| Part | Where |
| --- | --- |
| Templates, marks, value formatting, PDF layout and the ZIP writer: host-independent, tested natively | `server/core` |
| The `generate-documents` operation on `attricat:host@1.4.0` | `server/component` |
| The generate dialog and the template editor (native UI), with their texts in English and Polish | `client` |
| The built-in templates, read by both the server and the UI | `templates/builtins.json` |
| Browser and API checks against a running Attricat | `e2e/verify.mjs` |

The PDF writer is the SDK's [`attricat-pdf`](https://github.com/attricat/attricat-extension-sdk/tree/main/crates/attricat-pdf)
crate. Until the SDK release that carries it is tagged, `server/core/Cargo.toml`
builds against a sibling checkout at
`../attricat-extension-sdk/tasks/pdf-crate`.

The template checks exist twice: `server/core/src/template.rs` decides, and
`client/templates.ts` repeats them so the editor can point at a mistake while
someone types. Change them together.

### Test against a running Attricat

Unit tests are not sufficient. With a development server running and a
signed-in owner's session file:

```sh
ATTRICAT_URL=http://127.0.0.1:<web-port> ATTRICAT_SESSION_FILE=.session \
  ATTRICAT_ARCHIVE=dist/attricat-documents-0.1.0.tar.zst just e2e
```

## License

MIT. See [LICENSE](LICENSE). The embedded IBM Plex fonts are licensed under
the SIL Open Font License.
