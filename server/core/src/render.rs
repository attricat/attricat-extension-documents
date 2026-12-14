//! A record's document as Typst markup, and the render jobs that carry it
//! to a render service (attricat-render's protocol v1).
//!
//! A template becomes Typst markup ([`markup`]) in which every piece of
//! text, the template's and the record's alike, is a string literal, so no
//! value can change the layout. The service sets it in IBM Plex Sans, whose
//! semibold face Typst names "IBM Plex Sans SmBld".
//!
//! The same template and values always give the same markup and the same
//! job bytes, so a replayed operation batch appends an identical piece.

use std::fmt::Write;

use serde_json::{Value, json};

use crate::template::{
    Block, CellAlign, Inline, PageFormat, RECORD_FINGERPRINT, RECORD_ID, RECORD_VALUES, Template,
    Values, fill, parse,
};

/// What a field without a saved value prints in the body.
const PLACEHOLDER: &str = "-";
/// The file a job's markup is sent as.
const MAIN: &str = "main.typ";

/// The page set-up and styles every document shares. Sizes are the ones
/// the editor and the preview draw (client/app/styles.ts). The semibold
/// face is a family of its own in Typst: `#semibold` sets text in it.
const PREAMBLE: &str = r#"#set text(font: "IBM Plex Sans", size: 10pt)
#set par(leading: 0.45em, spacing: 8pt)
#let semibold(body) = text(font: "IBM Plex Sans SmBld", body)
#show heading: set text(font: "IBM Plex Sans SmBld")
#show heading.where(level: 1): set text(size: 14pt)
#show heading.where(level: 1): set block(above: 14pt, below: 6pt)
#show heading.where(level: 2): set text(size: 11.5pt)
#show heading.where(level: 2): set block(above: 10pt, below: 4pt)
#set table(stroke: (x, y) => (bottom: 0.5pt + luma(75%)), inset: (x: 4pt, y: 4.5pt))
#show table: set text(size: 9.5pt)
#show table: set block(above: 8pt, below: 8pt)
#let rule = line(length: 100%, stroke: 0.5pt + luma(75%))
"#;

/// What rendering a record found.
#[derive(Debug, Default, PartialEq)]
pub struct Outcome {
    /// The record's title on the page.
    pub title: String,
    /// The attribute codes the template names that the record has no value
    /// for, sorted.
    pub missing: Vec<String>,
}

/// Text as a Typst string literal.
fn string(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            c if c.is_control() => out.push(' '),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

struct Writer<'a> {
    values: &'a dyn Values,
    missing: Vec<String>,
    out: String,
}

impl Writer<'_> {
    /// A line's text and fields, as markup.
    fn line(&mut self, line: &[Inline]) {
        for inline in line {
            match inline {
                Inline::Text { text } => self.text(text),
                Inline::Field { code } => match code.as_str() {
                    RECORD_ID => self.text(self.values.record_id()),
                    RECORD_FINGERPRINT => {
                        let fingerprint = self.values.fingerprint();
                        self.text(&fingerprint[..16.min(fingerprint.len())]);
                    }
                    RECORD_VALUES => {
                        for (index, (code, value)) in self.values.all().iter().enumerate() {
                            if index > 0 {
                                self.out.push_str("#linebreak()");
                            }
                            self.text(&format!("{code}: {value}"));
                        }
                    }
                    code => match self.values.value(code) {
                        Some(value) => self.text(value),
                        None => {
                            self.missing.push(code.to_owned());
                            self.text(PLACEHOLDER);
                        }
                    },
                },
            }
        }
    }

    fn text(&mut self, text: &str) {
        if !text.is_empty() {
            self.out.push('#');
            self.out.push_str(&string(text));
        }
    }

    /// A line as a content block: `[…]`.
    fn content(&mut self, line: &[Inline]) {
        self.out.push('[');
        self.line(line);
        self.out.push(']');
    }

    fn blocks(&mut self, blocks: &[Block]) {
        for block in blocks {
            self.block(block);
            self.out.push_str("\n\n");
        }
    }

    fn block(&mut self, block: &Block) {
        match block {
            Block::Heading { level, text } => {
                if text.is_empty() {
                    return;
                }
                let _ = write!(self.out, "#heading(level: {level})");
                self.content(text);
            }
            Block::Paragraph { lines } => {
                if lines.iter().all(Vec::is_empty) {
                    self.out.push_str("#v(8pt)");
                    return;
                }
                for (index, line) in lines.iter().enumerate() {
                    if index > 0 {
                        self.out.push_str("#linebreak()");
                    }
                    self.line(line);
                }
            }
            Block::Rule => self.out.push_str("#rule"),
            Block::Table {
                header,
                aligns,
                rows,
            } => {
                let columns = vec!["1fr"; aligns.len()].join(", ");
                let aligns: Vec<&str> = aligns
                    .iter()
                    .map(|align| match align {
                        CellAlign::Left => "left",
                        CellAlign::Center => "center",
                        CellAlign::Right => "right",
                    })
                    .collect();
                let _ = writeln!(
                    self.out,
                    "#table(columns: ({columns},), align: ({},),",
                    aligns.join(", ")
                );
                for (index, row) in rows.iter().enumerate() {
                    let head = *header && index == 0;
                    if head {
                        self.out.push_str("table.header(");
                    }
                    for cell in row {
                        if head {
                            self.out.push_str("semibold");
                        }
                        self.content(cell);
                        self.out.push_str(", ");
                    }
                    if head {
                        self.out.push_str("),");
                    }
                    self.out.push('\n');
                }
                self.out.push(')');
            }
            Block::Values => {
                let all = self.values.all();
                if all.is_empty() {
                    self.text(PLACEHOLDER);
                    return;
                }
                self.out.push_str("#table(columns: (2fr, 3fr),\n");
                for (code, value) in all {
                    let _ = writeln!(self.out, "[#{}], [#{}],", string(code), string(value));
                }
                self.out.push(')');
            }
            Block::Columns { widths, columns } => {
                let widths: Vec<String> = widths.iter().map(|width| format!("{width}fr")).collect();
                let _ = writeln!(
                    self.out,
                    "#grid(columns: ({},), column-gutter: 16pt,",
                    widths.join(", ")
                );
                for column in columns {
                    self.out.push_str("[\n");
                    self.blocks(column);
                    self.out.push_str("],\n");
                }
                self.out.push(')');
            }
            Block::Box {
                border,
                fill,
                content,
            } => {
                let stroke = if *border { "0.5pt + luma(60%)" } else { "none" };
                let fill = if *fill { "luma(95%)" } else { "none" };
                let _ = writeln!(
                    self.out,
                    "#block(width: 100%, inset: 8pt, radius: 2pt, stroke: {stroke}, fill: {fill})["
                );
                self.blocks(content);
                self.out.push(']');
            }
        }
    }
}

/// The record's title: the template's title filled in, or the record's ID
/// when that comes out empty.
fn title(template: &Template, values: &dyn Values, missing: &mut Vec<String>) -> String {
    // The template was validated when the run was prepared; a title that
    // does not parse prints the record's ID rather than failing the batch.
    let parts = parse(&template.title).unwrap_or_default();
    match fill(&parts, values, "", missing).trim() {
        "" => values.record_id().to_owned(),
        title => title.to_owned(),
    }
}

/// The Typst markup a record's document is set from.
pub fn markup(template: &Template, values: &dyn Values) -> (String, Outcome) {
    let mut missing = Vec::new();
    let title = title(template, values, &mut missing);
    let mut writer = Writer {
        values,
        missing,
        out: String::from(PREAMBLE),
    };
    let paper = match template.page_size {
        PageFormat::A4 => "a4",
        PageFormat::Letter => "us-letter",
    };
    let _ = writeln!(writer.out, "#set document(title: {})", string(&title));
    let _ = writeln!(
        writer.out,
        "#set page(paper: \"{paper}\", margin: (x: 48pt, top: 48pt, bottom: 60pt), footer-descent: 40%, \
         footer: context {{ set text(size: 8pt, fill: luma(45%)); {}; h(1fr); counter(page).display(\"1 / 1\", both: true) }})",
        string(&template.name)
    );
    let _ = writeln!(
        writer.out,
        "#block(below: 8pt, text(size: 18pt, semibold({})))\n#rule\n",
        string(&title)
    );
    writer.blocks(&template.layout());
    let mut missing = writer.missing;
    missing.sort();
    missing.dedup();
    (writer.out, Outcome { title, missing })
}

/// One document of a render job: its markup as the job's main file.
pub fn job_document(markup: &str) -> Value {
    json!({ "source": { "main": MAIN, "files": { MAIN: markup } } })
}

/// What a job makes of its documents: one PDF titled `title`. `tagged`
/// adds the structure screen readers use.
fn job_output(title: &str, tagged: bool) -> Value {
    json!({ "format": "pdf", "title": title, "tagged": tagged })
}

/// A job for one record's document.
pub fn job(markup: &str, title: &str) -> Vec<u8> {
    json!({ "documents": [job_document(markup)], "output": job_output(title, true) })
        .to_string()
        .into_bytes()
}

/// A combined job is written a record at a time: this start, then each
/// record's [`job_piece`], then [`job_end`]. Together they are one job
/// whose documents the service merges in order.
pub const JOB_START: &str = "{\"documents\":[";

/// A record's document within a combined job: after the first, each one
/// starts with a comma.
pub fn job_piece(markup: &str, first: bool) -> String {
    let document = job_document(markup).to_string();
    if first {
        document
    } else {
        format!(",{document}")
    }
}

/// The end of a combined job titled `title`.
pub fn job_end(title: &str) -> String {
    format!("],\"output\":{}}}", job_output(title, false))
}

#[cfg(test)]
mod tests {
    use typst::diag::{FileError, FileResult};
    use typst::foundations::{Bytes, Datetime, Duration};
    use typst::syntax::{FileId, RootedPath, Source, VirtualPath, VirtualRoot};
    use typst::text::{Font, FontBook};
    use typst::utils::LazyHash;
    use typst::{Library, LibraryExt, World};
    use typst_layout::PagedDocument;

    use super::*;
    use crate::template::tests::{sample, template};

    /// The fonts the render service bundles, for setting markup here as it
    /// would.
    const FONTS: &[&[u8]] = &[
        include_bytes!("../fonts/IBMPlexSans-Regular.ttf"),
        include_bytes!("../fonts/IBMPlexSans-SemiBold.ttf"),
    ];

    struct Sandbox {
        library: LazyHash<Library>,
        book: LazyHash<FontBook>,
        fonts: Vec<Font>,
        main: Source,
    }

    impl World for Sandbox {
        fn library(&self) -> &LazyHash<Library> {
            &self.library
        }
        fn book(&self) -> &LazyHash<FontBook> {
            &self.book
        }
        fn main(&self) -> FileId {
            self.main.id()
        }
        fn source(&self, id: FileId) -> FileResult<Source> {
            if id == self.main.id() {
                Ok(self.main.clone())
            } else {
                Err(FileError::AccessDenied)
            }
        }
        fn file(&self, _id: FileId) -> FileResult<Bytes> {
            Err(FileError::AccessDenied)
        }
        fn font(&self, index: usize) -> Option<Font> {
            self.fonts.get(index).cloned()
        }
        fn today(&self, _offset: Option<Duration>) -> Option<Datetime> {
            None
        }
    }

    /// Sets markup as the render service does, or names Typst's errors.
    fn typeset(markup: String) -> Result<Vec<u8>, String> {
        let fonts: Vec<Font> = FONTS
            .iter()
            .flat_map(|data| Font::iter(Bytes::new(*data)))
            .collect();
        let path = VirtualPath::new(MAIN).map_err(|error| format!("{error:?}"))?;
        let world = Sandbox {
            library: LazyHash::new(Library::default()),
            book: LazyHash::new(FontBook::from_fonts(&fonts)),
            fonts,
            main: Source::new(
                FileId::new(RootedPath::new(VirtualRoot::Project, path)),
                markup,
            ),
        };
        let document = typst::compile::<PagedDocument>(&world)
            .output
            .map_err(|errors| format!("{errors:?}"))?;
        typst_pdf::pdf(&document, &typst_pdf::PdfOptions::default())
            .map_err(|errors| format!("{errors:?}"))
    }

    fn document(template: &Template, values: &dyn Values) -> Result<(Vec<u8>, Outcome), String> {
        let (markup, outcome) = markup(template, values);
        Ok((typeset(markup)?, outcome))
    }

    #[test]
    fn jobs_carry_the_markup_and_a_combined_job_is_one_document_list() {
        let (markup, outcome) = markup(&template("{{ title }}", "x"), &sample());
        let one: Value = serde_json::from_slice(&job(&markup, &outcome.title)).unwrap();
        assert_eq!(
            one["documents"][0]["source"]["files"]["main.typ"],
            markup.as_str()
        );
        assert_eq!(
            one["output"],
            json!({"format": "pdf", "title": "Łożysko 6204", "tagged": true})
        );
        let combined = format!(
            "{JOB_START}{}{}{}",
            job_piece(&markup, true),
            job_piece(&markup, false),
            job_end("Sheet")
        );
        let combined: Value = serde_json::from_str(&combined).unwrap();
        assert_eq!(combined["documents"].as_array().unwrap().len(), 2);
        assert_eq!(combined["output"]["title"], "Sheet");
    }

    fn count(bytes: &[u8], needle: &str) -> usize {
        bytes
            .windows(needle.len())
            .filter(|w| *w == needle.as_bytes())
            .count()
    }

    #[test]
    fn a_document_is_a_pdf_and_reports_missing_values() {
        let template = template(
            "{{ title }}",
            "# Details\n| SKU | {{ sku }} |\n| Price | {{ price }} |\n\n{{ record.values }}\n{{ sku }}",
        );
        let (bytes, outcome) = document(&template, &sample()).unwrap();
        assert!(bytes.starts_with(b"%PDF-1."));
        assert!(bytes.ends_with(b"%%EOF") || bytes.ends_with(b"%%EOF\n"));
        assert_eq!(count(&bytes, "/Type/Page/"), 1);
        assert_eq!(outcome.title, "Łożysko 6204");
        assert_eq!(outcome.missing, ["sku"]);
        assert_eq!(document(&template, &sample()).unwrap().0, bytes);
    }

    #[test]
    fn an_empty_title_falls_back_to_the_record_id() {
        let (_, outcome) = document(&template("{{ name }}", "x"), &sample()).unwrap();
        assert_eq!(outcome.title, "rec-1");
        assert_eq!(outcome.missing, ["name"]);
    }

    #[test]
    fn text_and_values_cannot_change_the_layout() {
        let mut values = sample();
        values
            .values
            .insert("price", "#pagebreak() ] \" \\ {{ x }}");
        let template = template(
            "{{ price }}",
            "#pagebreak() [x] \"quoted\" \\ {{ price }}\n| a ] | {{ price }} |",
        );
        let (markup, _) = markup(&template, &values);
        assert!(!markup.contains("\n#pagebreak"), "{markup}");
        let (bytes, _) = document(&template, &values).unwrap();
        assert_eq!(count(&bytes, "/Type/Page/"), 1);
    }

    #[test]
    fn a_long_body_continues_on_more_pages() {
        let body = "line {{ title }}\n".repeat(150);
        let (bytes, _) = document(&template("", &body), &sample()).unwrap();
        assert!(count(&bytes, "/Type/Page/") >= 2);
    }

    #[test]
    fn columns_and_boxes_render() {
        let mut layout = template("{{ title }}", "x");
        layout.body = String::new();
        layout.content = Some(
            serde_json::from_str(
                r#"[
            {"type": "columns", "widths": [1, 2], "columns": [
                [{"type": "box", "border": true, "content": [
                    {"type": "heading", "level": 2, "text": [{"type": "text", "text": "Dane"}]},
                    {"type": "table", "header": false, "aligns": ["left", "right"], "rows": [
                        [[{"type": "text", "text": "Cena"}], [{"type": "field", "code": "price"}]]
                    ]}
                ]}],
                [{"type": "box", "fill": true, "content": [{"type": "values"}]}]
            ]},
            {"type": "rule"},
            {"type": "paragraph", "lines": [[{"type": "field", "code": "record.id"}], []]}
        ]"#,
            )
            .unwrap(),
        );
        layout.validate().unwrap();
        let (bytes, outcome) = document(&layout, &sample()).unwrap();
        assert_eq!(count(&bytes, "/Type/Page/"), 1);
        assert!(outcome.missing.is_empty());
    }

    #[test]
    fn letter_pages_have_their_size() {
        let mut template = template("", "x");
        template.page_size = PageFormat::Letter;
        let (bytes, _) = document(&template, &sample()).unwrap();
        assert_eq!(count(&bytes, "/MediaBox[0 0 612 792]"), 1);
    }
}
