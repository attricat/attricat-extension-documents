// End-to-end verification against a running Attricat (host API 1.4 or newer).
//
//   ATTRICAT_URL=http://127.0.0.1:3000 ATTRICAT_SESSION_FILE=.session just e2e
//
// ATTRICAT_SESSION_FILE is JSON with the `session` and `csrf` cookie values of
// a signed-in workspace owner (an `acli --session-file` works). With
// ATTRICAT_ARCHIVE=dist/attricat-documents-<version>.tar.zst the script first
// replaces the installed release with that archive, grants what the manifest
// asks for and enables it; without it, the extension must already be enabled.
//
// The script writes a template of its own in the Document templates
// application, creates a uniquely named blueprint and a record, generates the
// record's document from the record page in a real browser, and checks the
// file and what the run left on the record.

import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const EXTENSION = 'attricat-documents';
const WEB = (process.env.ATTRICAT_URL ?? '').replace(/\/$/, '');
const SESSION_FILE = process.env.ATTRICAT_SESSION_FILE;
if (!WEB || !SESSION_FILE) {
  console.error('Set ATTRICAT_URL and ATTRICAT_SESSION_FILE.');
  process.exit(2);
}
const session = JSON.parse(readFileSync(SESSION_FILE, 'utf8'));
const cookie = `attricat_session=${session.session}; attricat_csrf=${session.csrf}`;
const suffix = Date.now().toString(36);
let failures = 0;

const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok || !detail ? '' : ` — ${detail}`}`);
  if (!ok) failures += 1;
};

const send = async (method, path, headers, body) => {
  const response = await fetch(`${WEB}/api${path}`, {
    method,
    headers: { cookie, 'x-attricat-csrf': session.csrf, ...headers },
    body,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
};
const api = (method, path, body) =>
  send(method, path, { 'content-type': 'application/json' }, body === undefined ? undefined : JSON.stringify(body));

let browser;
const shots = process.env.ATTRICAT_SCREENSHOTS;
const step = async (label, run) => {
  try {
    await run();
    check(label, true);
  } catch (error) {
    check(label, false, error.message.split('\n')[0]);
    if (shots)
      for (const open of browser?.contexts().flatMap((context) => context.pages()) ?? [])
        await open.screenshot({ path: `${shots}/failed-${failures}.png`, fullPage: true }).catch(() => null);
  }
};

// ------------------------------------------------------------ installation --
if (process.env.ATTRICAT_ARCHIVE) {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  await api('DELETE', `/extensions/${EXTENSION}`).catch(() => null);
  await send('POST', '/extensions/sideload', { 'content-type': 'application/zstd' }, readFileSync(process.env.ATTRICAT_ARCHIVE));
  for (const capability of [...manifest.permissions, ...manifest.optional_permissions])
    await api('POST', `/extensions/${EXTENSION}/grants`, { grant_kind: 'capability', grant_id: capability });
  await api('POST', `/extensions/${EXTENSION}/enable`);
  console.log(`installed ${process.env.ATTRICAT_ARCHIVE}`);
}
const installation = (await api('GET', `/extensions/${EXTENSION}`)).installation;
check('extension is enabled', installation.state === 'enabled', installation.state);

// The dialog offers templates by name, the first one first: this name sorts
// before the built-in ones, so the run below uses it.
const template = {
  id: 'e2e-sheet',
  name: `A-e2e sheet ${suffix}`,
  title: '{{ title }}',
  body: '# Zażółć gęślą jaźń\n\n| Field | Value |\n|---|---:|\n| Price | {{ price }} |\n| Colour | {{ colour }} |\n\n{{ record.values }}',
  page_size: 'a4',
  attach_to: 'datasheet',
};

// ---------------------------------------------------------------- fixtures --
const blueprintCode = `documents_e2e_${suffix}`;
const definition = `format_version: 1
code: ${blueprintCode}
name: Documents e2e ${suffix}
kind: record

views:
  dropdown_option:
    type: dropdown_option
    fields: [title]
  detail:
    type: stack
    extensions:
      - ${EXTENSION}/generate-record-document
  table:
    type: table
    extensions:
      - ${EXTENSION}/generate-row-document
      - ${EXTENSION}/generate-selection-documents
    columns:
      - field: title

attributes:
  - code: title
    value_type: string
  - code: price
    value_type: number
  - code: colour
    value_type: string
  - code: datasheet
    value_type: file
`;
const defaultContext = (await api('GET', '/contexts')).find((item) => item.code === 'default');
const created = await api('POST', '/blueprints', { definition });
const blueprint = created.blueprint ?? created;
await api('POST', `/blueprints/${blueprint.id}/versions/${blueprint.version}/publish`);
const scalar = (code, value) => ({ kind: 'scalar', attribute_code: code, value, context_id: defaultContext.id });
const record = (
  await api('POST', '/v1/records', {
    blueprint: { code: blueprintCode, version: blueprint.version },
    values: [scalar('title', `Łożysko ${suffix}`), scalar('price', 12345.5)],
  })
).id;
console.log(`fixtures: blueprint ${blueprintCode}, record ${record}`);

// ---------------------------------------------------------------- browser --
browser = await chromium.launch();
const browserContext = await browser.newContext({ viewport: { width: 1400, height: 1100 }, locale: 'en-US' });
const { hostname } = new URL(WEB);
await browserContext.addCookies([
  { name: 'attricat_session', value: session.session, domain: hostname, path: '/' },
  { name: 'attricat_csrf', value: session.csrf, domain: hostname, path: '/' },
]);
const page = await browserContext.newPage();

try {
  await step('templates application: a template is written and saved', async () => {
    await page.goto(`${WEB}/extensions/${EXTENSION}/templates`);
    const app = page.frameLocator('iframe[sandbox]').first();
    await app.getByRole('heading', { name: 'Document templates' }).waitFor({ timeout: 90_000 });
    // Templates an earlier run left behind go first.
    const leftover = app.getByRole('button', { name: /^A-e2e sheet/ });
    while ((await leftover.count()) > 0) {
      await leftover.first().click();
      await app.getByRole('button', { name: 'Delete', exact: true }).first().click();
      await app.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
      await app.getByText('Deleted.').waitFor();
    }
    await app.getByRole('button', { name: 'New template' }).click();
    await app.getByLabel('Name', { exact: true }).fill(template.name);
    await app.getByLabel('ID', { exact: true }).fill(template.id);
    await app.getByLabel('Save to file field', { exact: true }).fill(template.attach_to);
    await app.getByRole('textbox', { name: 'Title' }).click();
    await page.keyboard.type('{{ title }}');
    await app.getByRole('textbox', { name: 'Body' }).click();
    await page.keyboard.type('# Zażółć gęślą jaźń');
    await page.keyboard.press('Enter');
    await app.getByRole('button', { name: 'Table' }).click();
    for (const [index, cell] of ['Field', 'Value', 'Price', '{{ price }}', 'Colour', '{{ colour }}'].entries()) {
      if (index > 0) await page.keyboard.press('Tab');
      await page.keyboard.type(cell);
    }
    await app.getByRole('button', { name: 'Align right' }).click();
    await app.locator('.editor-body > p').last().click();
    await app.getByRole('button', { name: 'All values' }).click();
    if (shots) await page.screenshot({ path: `${shots}/templates.png`, fullPage: true });
    await app.getByRole('button', { name: 'Save', exact: true }).click();
    await app.getByText('Saved.').waitFor({ timeout: 30_000 });
  });

  await step('insert field: a blueprint’s fields are suggested, and kept for the template', async () => {
    const app = page.frameLocator('iframe[sandbox]').first();
    const fieldsOf = `Fields of Documents e2e ${suffix}`;
    await app.getByRole('button', { name: 'Insert field' }).click();
    await app.getByRole('button', { name: 'Choose a blueprint…' }).click();
    // Attricat draws the picker outside the frame.
    const picker = page.getByRole('dialog', { name: 'Blueprint for field suggestions' });
    await picker.getByRole('combobox', { name: 'Blueprint' }).click({ timeout: 30_000 });
    await page.getByRole('option', { name: `Documents e2e ${suffix}` }).click();
    await picker.getByRole('button', { name: 'Choose' }).click();
    const fields = app.getByRole('group', { name: fieldsOf });
    await fields.waitFor({ timeout: 30_000 });
    for (const code of ['title', 'price', 'colour'])
      if ((await fields.getByRole('button', { name: new RegExp(`^${code}`) }).getAttribute('aria-disabled')) !== null)
        throw new Error(`${code} is not offered`);
    const datasheet = fields.getByRole('button', { name: /^datasheet:/ });
    if ((await datasheet.getAttribute('aria-disabled')) !== 'true') throw new Error('a file field is offered');
    if (shots) await page.screenshot({ path: `${shots}/suggestions.png`, fullPage: true });
    // A visit later, the template still suggests that blueprint's fields.
    await page.reload();
    await app.getByRole('heading', { name: 'Document templates' }).waitFor({ timeout: 90_000 });
    await app.getByRole('button', { name: 'Insert field' }).click();
    await app.getByRole('group', { name: fieldsOf }).waitFor({ timeout: 30_000 });
  });

  await step('record action: the dialog generates the record’s document', async () => {
    await page.goto(`${WEB}/records/${record}`);
    await page.getByRole('button', { name: 'Generate document…' }).click({ timeout: 90_000 });
    const dialog = page.getByRole('dialog');
    await dialog.getByText('Generates a PDF document from this record.').waitFor({ timeout: 90_000 });
    if (shots) await page.screenshot({ path: `${shots}/dialog.png` });
    await dialog.getByRole('button', { name: 'Generate', exact: true }).click();
    await dialog.getByText('Done', { exact: true }).waitFor({ timeout: 180_000 });
    await dialog.getByText('1 generated', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Download e2e-sheet-1.pdf' }).waitFor();
    await dialog.getByRole('button', { name: 'Download report.json' }).waitFor();
    if (shots) await page.screenshot({ path: `${shots}/dialog-done.png` });
  });

  await step('the run tagged the record and its file is a PDF', async () => {
    const saved = await api('GET', `/records/${record}`);
    if (!saved.system_tags?.includes(`${EXTENSION}:document-generated`)) throw new Error(JSON.stringify(saved.system_tags));
    const last = saved.system_metadata?.[EXTENSION]?.last_document;
    if (last?.template !== template.id || last?.output !== 'individual') throw new Error(JSON.stringify(last));
    // The template saves each document to the record's `datasheet` field.
    if (!last.file_id) throw new Error(`the document was not saved to the record: ${JSON.stringify(last)}`);
    const response = await fetch(`${WEB}/api/extension-operation-runs/${last.run_id}/artifacts/${last.artifact_id}/download`, {
      headers: { cookie },
    });
    if (!response.ok) throw new Error(`PDF download → ${response.status}`);
    const pdf = Buffer.from(await response.arrayBuffer());
    if (pdf.subarray(0, 8).toString('latin1') !== '%PDF-1.7') throw new Error('not a PDF');
    if (!pdf.subarray(-6).toString('latin1').includes('%%EOF')) throw new Error('the PDF is cut short');
    // The fonts are embedded as subsets, and the title is in the properties.
    const text = pdf.toString('latin1');
    if (!text.includes('IBMPlexSans-SemiBold')) throw new Error('no embedded font');
    if (!text.includes('/Title <FEFF')) throw new Error('no title');
  });
} finally {
  await browser.close();
}

console.log(failures ? `${failures} check(s) failed` : 'All checks passed');
process.exit(failures ? 1 : 0);
