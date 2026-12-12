//! Laying a record out as PDF pages from a template.
//!
//! The same template and values always give the same bytes, so a replayed
//! operation batch appends an identical piece.

use attricat_pdf::{
    Align, Color, Column, Document, Face, Flow, Fonts, Margins, PageSize, StreamState, Stroke,
    Table, TextStyle, footer,
};

use crate::template::{Block, CellAlign, PageFormat, Template, Values, blocks, fill, parse};

const MARGIN: f64 = 48.0;
const FOOTER_BASELINE: f64 = 28.0;
/// What a mark without a saved value prints in the body.
const PLACEHOLDER: &str = "-";

const TITLE: TextStyle = TextStyle::new(Face::BOLD, 18.0).line_height(1.25);
const HEADING: TextStyle = TextStyle::new(Face::BOLD, 14.0).line_height(1.3);
const SUBHEADING: TextStyle = TextStyle::new(Face::BOLD, 11.5).line_height(1.3);
const BODY: TextStyle = TextStyle::new(Face::REGULAR, 10.0);
const CELL: TextStyle = TextStyle::new(Face::REGULAR, 9.5);
const CELL_HEADER: TextStyle = TextStyle::new(Face::BOLD, 9.5);
const MUTED: TextStyle = TextStyle::new(Face::REGULAR, 8.0).color(Color::gray(0.45));
const RULE: Stroke = Stroke::solid(0.5, Color::gray(0.75));

/// What rendering a record found.
#[derive(Debug, Default, PartialEq)]
pub struct Outcome {
    /// The record's title on the page.
    pub title: String,
    /// The attribute codes the template names that the record has no value
    /// for, sorted.
    pub missing: Vec<String>,
}

fn page_size(format: PageFormat) -> PageSize {
    match format {
        PageFormat::A4 => PageSize::A4,
        PageFormat::Letter => PageSize::LETTER,
    }
}

fn align(align: CellAlign) -> Align {
    match align {
        CellAlign::Left => Align::Left,
        CellAlign::Center => Align::Center,
        CellAlign::Right => Align::Right,
    }
}

/// Adds the record's pages to the document.
fn draw(doc: &mut Document, template: &Template, values: &dyn Values) -> Outcome {
    let mut missing = Vec::new();
    // The template was validated when the run was prepared; a body that
    // does not parse prints nothing rather than failing the batch.
    let title_parts = parse(&template.title).unwrap_or_default();
    let title = fill(&title_parts, values, "", &mut missing);
    let title = match title.trim() {
        "" => values.record_id().to_owned(),
        title => title.to_owned(),
    };
    let margins = Margins {
        top: MARGIN,
        right: MARGIN,
        bottom: MARGIN + 12.0,
        left: MARGIN,
    };
    let mut flow = Flow::new(doc, page_size(template.page_size), margins);
    flow.text(&title, &TITLE);
    flow.rule(RULE, 8.0);

    for block in blocks(&template.body).unwrap_or_default() {
        match block {
            Block::Gap => flow.space(8.0),
            Block::Rule => flow.rule(RULE, 8.0),
            Block::Heading { level, text } => {
                let style = if level == 1 { &HEADING } else { &SUBHEADING };
                let text = fill(&text, values, PLACEHOLDER, &mut missing);
                flow.space(6.0);
                // A heading stays with the line under it.
                flow.ensure(style.size * style.line_height + BODY.size * BODY.line_height);
                flow.text(&text, style);
                flow.space(2.0);
            }
            Block::Paragraph(lines) => {
                let text: Vec<String> = lines
                    .iter()
                    .map(|line| fill(line, values, PLACEHOLDER, &mut missing))
                    .collect();
                flow.text(&text.join("\n"), &BODY);
            }
            Block::Table {
                header,
                aligns,
                rows,
            } => {
                let mut fill_row = |row: &Vec<Vec<_>>| -> Vec<String> {
                    row.iter()
                        .map(|cell| fill(cell, values, PLACEHOLDER, &mut missing))
                        .collect()
                };
                let mut table = Table::new(
                    aligns
                        .iter()
                        .map(|&cell| Column {
                            weight: 1.0,
                            align: align(cell),
                        })
                        .collect(),
                );
                table.style = CELL;
                table.header_style = CELL_HEADER;
                table.header = header.as_ref().map(&mut fill_row);
                table.rows = rows.iter().map(&mut fill_row).collect();
                flow.table(&table);
            }
            Block::AllValues => {
                let mut table = Table::new(vec![Column::new(2.0), Column::new(3.0)]);
                table.style = CELL;
                table.rows = values
                    .all()
                    .iter()
                    .map(|(code, value)| vec![code.clone(), value.clone()])
                    .collect();
                if table.rows.is_empty() {
                    flow.text(PLACEHOLDER, &BODY);
                } else {
                    flow.table(&table);
                }
            }
        }
    }

    let pages = flow.pages();
    footer(
        doc,
        pages,
        margins,
        FOOTER_BASELINE,
        &MUTED,
        &template.name,
        |page, total| format!("{page} / {total}"),
    );
    missing.sort();
    missing.dedup();
    Outcome { title, missing }
}

/// One record as a whole PDF file.
pub fn document(template: &Template, values: &dyn Values) -> (Vec<u8>, Outcome) {
    let fonts = Fonts::plex();
    let mut doc = Document::new(&fonts);
    let outcome = draw(&mut doc, template, values);
    doc.set_title(&outcome.title);
    (doc.finish(), outcome)
}

/// The next record's pages of a combined PDF: the bytes to append, and the
/// state to continue from once they are written.
pub fn combined_step(
    state: StreamState,
    template: &Template,
    values: &dyn Values,
) -> (Vec<u8>, StreamState, Outcome) {
    let fonts = Fonts::plex();
    let mut doc = Document::resume(&fonts, state);
    doc.set_title(&template.name);
    let outcome = draw(&mut doc, template, values);
    let (bytes, state) = doc.flush();
    (bytes, state, outcome)
}

/// The end of a combined PDF, after its last record.
pub fn combined_end(state: StreamState) -> Vec<u8> {
    attricat_pdf::close(&Fonts::plex(), state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::template::tests::{sample, template};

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
        let (bytes, outcome) = document(&template, &sample());
        assert!(bytes.starts_with(b"%PDF-1.7"));
        assert!(bytes.ends_with(b"%%EOF\n"));
        assert_eq!(count(&bytes, "/Type /Page "), 1);
        assert_eq!(outcome.title, "Łożysko 6204");
        assert_eq!(outcome.missing, ["sku"]);
        assert!(bytes.len() < 40_000, "{} bytes", bytes.len());
        assert_eq!(document(&template, &sample()).0, bytes);
    }

    #[test]
    fn an_empty_title_falls_back_to_the_record_id() {
        let (_, outcome) = document(&template("{{ name }}", "x"), &sample());
        assert_eq!(outcome.title, "rec-1");
        assert_eq!(outcome.missing, ["name"]);
    }

    #[test]
    fn a_long_body_continues_on_more_pages() {
        let body = "line {{ title }}\n".repeat(150);
        let (bytes, _) = document(&template("", &body), &sample());
        assert_eq!(count(&bytes, "/Type /Page "), 3);
    }

    #[test]
    fn a_combined_pdf_holds_every_record() {
        let template = template("{{ title }}", "{{ record.values }}");
        let mut bytes = Vec::new();
        let mut state = StreamState::default();
        for _ in 0..3 {
            let (piece, next, _) = combined_step(state.clone(), &template, &sample());
            // A replayed step appends the same bytes.
            assert_eq!(combined_step(state, &template, &sample()).0, piece);
            bytes.extend_from_slice(&piece);
            state = next;
        }
        assert_eq!(state.length(), bytes.len() as u64);
        bytes.extend_from_slice(&combined_end(state));
        assert_eq!(count(&bytes, "/Type /Page "), 3);
        assert!(count(&bytes, "/Count 3") == 1);
        assert!(bytes.ends_with(b"%%EOF\n"));
    }

    #[test]
    fn letter_pages_have_their_size() {
        let mut template = template("", "x");
        template.page_size = PageFormat::Letter;
        let (bytes, _) = document(&template, &sample());
        assert_eq!(count(&bytes, "/MediaBox [0 0 612 792]"), 1);
    }
}
