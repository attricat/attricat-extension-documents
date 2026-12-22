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

Documents does not set PDFs itself: it sends each document to a render
service, [attricat-render](../../attricat-render), which you run next to
Attricat. Start it first, with a token of your choosing.

1. Build the archive with `just pack` (or take one from a release).
2. In Attricat, open **Manage → Extensions → Upload archive** and choose
   `dist/attricat-documents-<version>.tar.zst`.
3. Set the configuration's `render_url` to the service's HTTPS origin
   (`https://host` or `https://host:port`, no path), and the `render_token`
   secret to its token.
4. Grant the permissions, approve the `render` host permission's
   destination (the host and port of `render_url`) on the **Permissions**
   tab, and enable the extension.

It needs extension host API 1.7, which Attricat 1.45.0 introduced. From
0.6.2 the preview reads its sample record at `/api/records/<id>`, which needs
Attricat 1.54.0; 0.6.1 is the last version for earlier releases.
Documents 0.5.0 runs on host API 1.6 (Attricat 1.44.0): it sets PDFs inside
the extension, without columns and boxes, and makes no network requests;
0.4.0 runs on host API 1.5, without field suggestions from a blueprint, and
0.3.0 on host API 1.4, without the record picker either.

The service may be on a public host or a private network (an RFC 1918,
shared or loopback address); a private one needs its certificate's
authority in Attricat's `EXTENSION_PRIVATE_EGRESS_CA_FILE` unless a public
one signed it. Changing `render_url` withdraws the approval until an
administrator approves the new destination.

A record's values travel to the service in each job. attricat-render sets a
job sent this way and answers with the PDF without keeping either. Run it
where those values may go.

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
| `network.request`, the `render` host permission | Send documents to the render service and keep the PDFs it answers with. |
| `secrets.read` | Send the render service its token (`render_token`); the host adds it to each request, and the extension never sees it. |
| `artifacts.read` | Send the run's jobs, and turn the PDFs the service answered with into the run's files. |
| `attricat.write` (optional) | Save each generated document to a file field of its record. Grant it only if a template does that. |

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
Templates saved by Documents 0.5.0 or earlier were saved as text, with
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
- A document is at most 64 MiB, one in a ZIP or saved to a record's file
  at most 16 MiB.
- Images and values of linked records cannot be printed yet.

## Develop

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-tools --locked
pnpm install

just check   # fmt, clippy, Rust and UI tests
just pack    # dist/attricat-documents-<version>.tar.zst
cargo run -p attricat-documents-core --example sample -- job.json datasheet
cargo run -p attricat-documents-core --example sample -- combined.json datasheet 3
```

The example writes a render job; send it to a running attricat-render with
`curl -X POST --data-binary @job.json -H "authorization: Bearer $TOKEN"
https://render.mock.test:9443/v1/render -o sample.pdf`.

| Part | Where |
| --- | --- |
| Templates and their blocks, value formatting, a record's document as Typst markup and the render jobs that carry it, and the ZIP writer: host-independent, tested natively | `server/core` |
| The `generate-documents` operation on `attricat:host@1.7.0`, and the render service it talks to (`service.rs`) | `server/component` |
| The generate dialog (native UI), where templates are kept, and the texts in English and Polish | `client` |
| The Document templates application (Frame UI, Preact and ProseMirror): the editor's schema and its conversion to and from blocks (and from 0.5.0's text) are in `document.ts`, the preview's value formatting in `sample.ts`, field suggestions in `suggestions.ts` | `client/app` |
| The built-in templates, read by both the server and the UI | `templates/builtins.json` |
| Browser and API checks against a running Attricat | `e2e/verify.mjs` |

Documents are set with [Typst](https://github.com/typst/typst) by the
render service. A template's blocks become Typst markup
(`server/core/src/render.rs`) in which every piece of text, the template's
and the record's, is a string literal, so no value can change the layout.
A run writes each record's job as a run output (`*.render.json`) and POSTs
it to `/v1/render` with `transfer.exchange-v1`, which keeps the PDF the
service answers with as an input of the run. `artifacts.publish-input` makes
that the run's output and `files.attach.v1` saves it to a record, so a PDF
passes through the component only to go into a ZIP. A combined PDF is one
job holding every record's document, which the service merges. The tests set the markup with Typst
directly, with the fonts in `server/core/fonts` (IBM Plex Sans under the SIL
Open Font License), which the service bundles too.

For local development, run attricat-render's compose stack (TLS on port 9443
for `render.mock.test`) and start Attricat's API with
`ATTRICAT_DEVTOOLS=true`,
`EXTENSION_DEV_EGRESS_RESOLVE='*.mock.test=127.0.0.1:9443'` and
`EXTENSION_DEV_EGRESS_CA_FILE` set to the stack's root certificate. Then set
`render_url` to `https://render.mock.test`, `render_token` to the
service's token, and approve the destination `render.mock.test:443`
(`acli extension grant … --destination render.mock.test:443`).

The template checks exist twice: `server/core/src/template.rs` decides, and
`client/templates.ts` repeats them so the editor can point at a mistake while
someone types. Likewise, `client/app/document.ts` reads 0.5.0's text the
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
  ATTRICAT_ARCHIVE=dist/attricat-documents-0.6.2.tar.zst just e2e
```

## License

MIT. See [LICENSE](LICENSE). The embedded IBM Plex fonts are licensed under
the SIL Open Font License.
