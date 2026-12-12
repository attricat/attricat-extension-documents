//! Document templates. A template is text: a one-line title and a body in
//! which `{{ attribute_code }}` marks are replaced with a record's saved
//! values. A few line forms lay the body out:
//!
//! ```text
//! # Heading            ## Smaller heading
//! ---                  a horizontal rule
//! | Field | Value |    a table row; `|---|---:|` under the first row makes
//! |---|---:|           it a header, and `---:` aligns a column right
//! {{ record.values }}  on a line of its own: every saved value, as a table
//! ```
//!
//! Templates are written in the extension's Templates application, which
//! keeps each one in the extension's storage under [`storage_key`]. A run
//! pins its template when it starts, so it renders the template as it was
//! then. Until a template is saved there, the built-in ones apply.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

pub const MAX_TEMPLATES: usize = 12;
const MAX_NAME_CHARS: usize = 60;
const MAX_TITLE_CHARS: usize = 200;
const MAX_BODY_CHARS: usize = 4000;
const MAX_MARKS: usize = 60;
const MAX_COLUMNS: usize = 8;

/// The record's ID.
pub const RECORD_ID: &str = "record.id";
/// The first 16 hex digits of the captured content's SHA-256 fingerprint.
pub const RECORD_FINGERPRINT: &str = "record.fingerprint";
/// Every saved value.
pub const RECORD_VALUES: &str = "record.values";

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PageFormat {
    #[default]
    A4,
    Letter,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Template {
    pub id: String,
    pub name: String,
    /// The page title; when it comes out empty the record's ID is used.
    #[serde(default)]
    pub title: String,
    pub body: String,
    #[serde(default)]
    pub page_size: PageFormat,
    /// The code of a file attribute that keeps each record's document, when
    /// documents are generated as separate PDFs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attach_to: Option<String>,
}

/// The storage keys of saved templates start with this.
pub const STORAGE_PREFIX: &str = "template/";

/// The storage key a template is saved under.
pub fn storage_key(id: &str) -> String {
    format!("{STORAGE_PREFIX}{id}")
}

/// The templates every installation starts with.
pub fn builtins() -> Vec<Template> {
    serde_json::from_str(include_str!("../../../templates/builtins.json"))
        .expect("the built-in templates parse")
}

/// The template a run with the ID `id` uses: the saved one, when any
/// template is saved; otherwise a built-in one. `saved` is the template
/// stored under the ID's key, and `any_saved` whether storage holds
/// templates at all. The template is validated.
pub fn resolve(id: &str, saved: Option<Template>, any_saved: bool) -> Result<Template, String> {
    let template = match saved {
        Some(template) => Some(template),
        None if any_saved => None,
        None => builtins().into_iter().find(|template| template.id == id),
    }
    .filter(|template| template.id == id)
    .ok_or_else(|| format!("The template \"{id}\" no longer exists."))?;
    template
        .validate()
        .map_err(|error| format!("The template \"{}\" cannot be used. {error}", template.name))?;
    Ok(template)
}

/// One piece of parsed template text.
#[derive(Clone, Debug, PartialEq)]
pub enum Part {
    Text(String),
    /// A `{{ name }}` mark: an attribute code or a `record.*` name.
    Mark(String),
}

fn valid_code(name: &str) -> bool {
    (1..=64).contains(&name.len())
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-')
}

/// Splits text into literal text and `{{ name }}` marks. A mark names an
/// attribute code (lowercase letters, digits, `_`, `-`) or one of the
/// `record.*` names; anything else, or an unclosed `{{`, is an error.
pub fn parse(text: &str) -> Result<Vec<Part>, String> {
    let mut parts = Vec::new();
    let mut rest = text;
    while let Some(start) = rest.find("{{") {
        if start > 0 {
            parts.push(Part::Text(rest[..start].to_owned()));
        }
        let after = &rest[start + 2..];
        let end = after
            .find("}}")
            .ok_or_else(|| "A `{{` mark is not closed with `}}`.".to_owned())?;
        let name = after[..end].trim();
        if !(valid_code(name) || matches!(name, RECORD_ID | RECORD_FINGERPRINT | RECORD_VALUES)) {
            return Err(format!(
                "`{{{{ {name} }}}}` is not an attribute code or a record.* mark."
            ));
        }
        parts.push(Part::Mark(name.to_owned()));
        rest = &after[end + 2..];
    }
    if !rest.is_empty() {
        parts.push(Part::Text(rest.to_owned()));
    }
    Ok(parts)
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum CellAlign {
    #[default]
    Left,
    Center,
    Right,
}

type Line = Vec<Part>;

/// One piece of a body's layout.
#[derive(Clone, Debug, PartialEq)]
pub enum Block {
    Heading {
        level: u8,
        text: Line,
    },
    /// Lines that follow one another; each starts a new line on the page.
    Paragraph(Vec<Line>),
    Rule,
    Table {
        header: Option<Vec<Line>>,
        aligns: Vec<CellAlign>,
        rows: Vec<Vec<Line>>,
    },
    /// Every saved value, as a table of codes and values.
    AllValues,
    /// The space an empty line leaves.
    Gap,
}

fn cells(line: &str) -> Vec<&str> {
    let line = line.strip_prefix('|').unwrap_or(line);
    let line = line.strip_suffix('|').unwrap_or(line);
    line.split('|').map(str::trim).collect()
}

/// A table's `|---|---:|` line, as its columns' alignment.
fn separator(line: &str) -> Option<Vec<CellAlign>> {
    cells(line)
        .into_iter()
        .map(|cell| {
            let dashes = cell.trim_matches(':');
            if dashes.is_empty() || !dashes.bytes().all(|b| b == b'-') {
                return None;
            }
            Some(match (cell.starts_with(':'), cell.ends_with(':')) {
                (true, true) => CellAlign::Center,
                (false, true) => CellAlign::Right,
                _ => CellAlign::Left,
            })
        })
        .collect()
}

/// Parses a body into blocks, with every mark checked.
pub fn blocks(body: &str) -> Result<Vec<Block>, String> {
    let mut blocks: Vec<Block> = Vec::new();
    let lines: Vec<&str> = body.lines().map(str::trim).collect();
    let mut index = 0;
    while index < lines.len() {
        let line = lines[index];
        index += 1;
        if line.is_empty() {
            if !matches!(blocks.last(), Some(Block::Gap) | None) {
                blocks.push(Block::Gap);
            }
        } else if let Some(text) = line.strip_prefix("## ") {
            blocks.push(Block::Heading {
                level: 2,
                text: parse(text.trim())?,
            });
        } else if let Some(text) = line.strip_prefix("# ") {
            blocks.push(Block::Heading {
                level: 1,
                text: parse(text.trim())?,
            });
        } else if line.len() >= 3 && line.bytes().all(|b| b == b'-') {
            blocks.push(Block::Rule);
        } else if line.starts_with('|') {
            let mut rows: Vec<Vec<Line>> = Vec::new();
            let mut header = None;
            let mut aligns = Vec::new();
            let mut row_index = index - 1;
            while row_index < lines.len() && lines[row_index].starts_with('|') {
                let line = lines[row_index];
                match separator(line) {
                    Some(found) if rows.len() == 1 && header.is_none() => {
                        header = rows.pop();
                        aligns = found;
                    }
                    Some(_) => {}
                    None => rows.push(
                        cells(line)
                            .into_iter()
                            .map(parse)
                            .collect::<Result<_, _>>()?,
                    ),
                }
                row_index += 1;
            }
            index = row_index;
            let columns = rows
                .iter()
                .chain(&header)
                .map(Vec::len)
                .max()
                .unwrap_or_default();
            if columns > MAX_COLUMNS {
                return Err(format!("A table has at most {MAX_COLUMNS} columns."));
            }
            aligns.resize(columns, CellAlign::Left);
            blocks.push(Block::Table {
                header,
                aligns,
                rows,
            });
        } else {
            let parts = parse(line)?;
            if parts == [Part::Mark(RECORD_VALUES.into())] {
                blocks.push(Block::AllValues);
            } else if let Some(Block::Paragraph(lines)) = blocks.last_mut() {
                lines.push(parts);
            } else {
                blocks.push(Block::Paragraph(vec![parts]));
            }
        }
    }
    if matches!(blocks.last(), Some(Block::Gap)) {
        blocks.pop();
    }
    Ok(blocks)
}

fn names(line: &Line) -> Vec<&str> {
    line.iter()
        .filter_map(|part| match part {
            Part::Mark(name) => Some(name.as_str()),
            Part::Text(_) => None,
        })
        .collect()
}

fn marks_of(block: &Block) -> Vec<&str> {
    match block {
        Block::Heading { text, .. } => names(text),
        Block::Paragraph(lines) => lines.iter().flat_map(names).collect(),
        Block::Table { header, rows, .. } => header
            .iter()
            .chain(rows)
            .flatten()
            .flat_map(names)
            .collect(),
        Block::AllValues => vec![RECORD_VALUES],
        Block::Rule | Block::Gap => Vec::new(),
    }
}

impl Template {
    /// Checks the template's bounds and every mark in it.
    pub fn validate(&self) -> Result<(), String> {
        if !(1..=32).contains(&self.id.len())
            || !self
                .id
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
        {
            return Err("Template IDs are 1-32 lowercase letters, digits, `-` or `_`.".into());
        }
        if self.name.trim().is_empty() || self.name.chars().count() > MAX_NAME_CHARS {
            return Err(format!("Template names are 1-{MAX_NAME_CHARS} characters."));
        }
        if self.title.contains('\n') || self.title.chars().count() > MAX_TITLE_CHARS {
            return Err(format!(
                "The title is one line of at most {MAX_TITLE_CHARS} characters."
            ));
        }
        if self.body.trim().is_empty() || self.body.chars().count() > MAX_BODY_CHARS {
            return Err(format!("The body is 1-{MAX_BODY_CHARS} characters."));
        }
        if let Some(code) = &self.attach_to
            && !valid_code(code)
        {
            return Err(format!(
                "`{code}` is not an attribute code to save documents to."
            ));
        }
        let title = parse(&self.title).map_err(|error| format!("Title: {error}"))?;
        if title.contains(&Part::Mark(RECORD_VALUES.into())) {
            return Err(
                "Title: `{{ record.values }}` spans several lines; use it in the body.".into(),
            );
        }
        let body = blocks(&self.body).map_err(|error| format!("Body: {error}"))?;
        let marks = title
            .iter()
            .filter(|part| matches!(part, Part::Mark(_)))
            .count()
            + body
                .iter()
                .map(|block| marks_of(block).len())
                .sum::<usize>();
        if marks > MAX_MARKS {
            return Err(format!("A template has at most {MAX_MARKS} marks."));
        }
        Ok(())
    }

    /// The attribute codes the template's marks name, and whether it prints
    /// every saved value.
    pub fn references(&self) -> (BTreeSet<String>, bool) {
        let mut codes = BTreeSet::new();
        let mut all = false;
        let body = blocks(&self.body).unwrap_or_default();
        let title = parse(&self.title).unwrap_or_default();
        let title_marks = names(&title).into_iter();
        for name in title_marks.chain(body.iter().flat_map(marks_of)) {
            if name == RECORD_VALUES {
                all = true;
            } else if !name.starts_with("record.") {
                codes.insert(name.to_owned());
            }
        }
        (codes, all)
    }
}

/// Checks the templates a run could use: each one, and that IDs are unique.
pub fn validate_all(templates: &[Template]) -> Result<(), String> {
    if templates.len() > MAX_TEMPLATES {
        return Err(format!("At most {MAX_TEMPLATES} templates."));
    }
    let mut seen = BTreeSet::new();
    for template in templates {
        template
            .validate()
            .map_err(|error| format!("Template `{}`: {error}", template.id))?;
        if !seen.insert(&template.id) {
            return Err(format!("Two templates have the ID `{}`.", template.id));
        }
    }
    Ok(())
}

/// What a record contributes to a document.
pub trait Values {
    fn value(&self, code: &str) -> Option<&str>;
    fn record_id(&self) -> &str;
    fn fingerprint(&self) -> &str;
    /// Every saved value, by attribute code.
    fn all(&self) -> &[(String, String)];
}

/// Replaces a line's marks with values. A mark without a saved value
/// becomes `placeholder`, and its code is added to `missing`.
pub fn fill(
    line: &[Part],
    values: &dyn Values,
    placeholder: &str,
    missing: &mut Vec<String>,
) -> String {
    let mut out = String::new();
    for part in line {
        match part {
            Part::Text(text) => out.push_str(text),
            Part::Mark(name) => match name.as_str() {
                RECORD_ID => out.push_str(values.record_id()),
                RECORD_FINGERPRINT => {
                    let fingerprint = values.fingerprint();
                    out.push_str(&fingerprint[..16.min(fingerprint.len())]);
                }
                RECORD_VALUES => {
                    let lines: Vec<String> = values
                        .all()
                        .iter()
                        .map(|(code, value)| format!("{code}: {value}"))
                        .collect();
                    out.push_str(&lines.join("\n"));
                }
                code => match values.value(code) {
                    Some(value) => out.push_str(value),
                    None => {
                        out.push_str(placeholder);
                        missing.push(code.to_owned());
                    }
                },
            },
        }
    }
    out
}

#[cfg(test)]
pub(crate) mod tests {
    use std::collections::BTreeMap;

    use super::*;

    pub(crate) struct Sample {
        pub values: BTreeMap<&'static str, &'static str>,
        pub all: Vec<(String, String)>,
    }

    impl Values for Sample {
        fn value(&self, code: &str) -> Option<&str> {
            self.values.get(code).copied()
        }
        fn record_id(&self) -> &str {
            "rec-1"
        }
        fn fingerprint(&self) -> &str {
            "0123456789abcdef0123"
        }
        fn all(&self) -> &[(String, String)] {
            &self.all
        }
    }

    pub(crate) fn sample() -> Sample {
        Sample {
            values: BTreeMap::from([("title", "Łożysko 6204"), ("price", "122,99")]),
            all: vec![
                ("title".into(), "Łożysko 6204".into()),
                ("price".into(), "122,99".into()),
            ],
        }
    }

    pub(crate) fn template(title: &str, body: &str) -> Template {
        Template {
            id: "sheet".into(),
            name: "Sheet".into(),
            title: title.into(),
            body: body.into(),
            page_size: PageFormat::A4,
            attach_to: None,
        }
    }

    fn text(value: &str) -> Part {
        Part::Text(value.into())
    }

    fn mark(value: &str) -> Part {
        Part::Mark(value.into())
    }

    #[test]
    fn builtins_are_valid() {
        let builtins = builtins();
        assert!(!builtins.is_empty());
        validate_all(&builtins).unwrap();
    }

    #[test]
    fn a_body_as_the_templates_application_writes_it_renders() {
        // Blocks apart by blank lines, a paragraph's lines kept together,
        // alignment on a header row (client/app/document.ts).
        let body = "# Prices\n\nItem code: {{ sku }}\nChecked by {{ approver }}\n\n---\n\n| Net | Gross |\n|---|---:|\n| {{ price_net }} | {{ price_gross }} |\n\n{{ record.values }}";
        let template = template("Offer for {{ title }}", body);
        template.validate().unwrap();
        let blocks = blocks(body).unwrap();
        assert!(matches!(&blocks[0], Block::Heading { level: 1, .. }));
        assert!(matches!(&blocks[2], Block::Paragraph(lines) if lines.len() == 2));
        assert!(matches!(&blocks[4], Block::Rule));
        assert!(matches!(
            &blocks[6],
            Block::Table { header: Some(_), aligns, rows }
                if aligns == &[CellAlign::Left, CellAlign::Right] && rows.len() == 1
        ));
        assert!(matches!(blocks.last(), Some(Block::AllValues)));
    }

    #[test]
    fn a_saved_template_wins_over_the_builtins() {
        let mut saved = template("", "{{ price }}");
        saved.id = "offer".into();
        assert_eq!(resolve("offer", Some(saved.clone()), true).unwrap(), saved);
        // Once anything is saved, the built-ins no longer apply.
        assert!(resolve("summary", None, true).is_err());
        // Before that, they do.
        assert_eq!(resolve("summary", None, false).unwrap().id, "summary");
        assert!(resolve("offer", None, false).is_err());
        // A stored template answers only to its own ID, and must be valid.
        assert!(resolve("other", Some(saved.clone()), true).is_err());
        saved.body = "{{ Not A Code }}".into();
        let error = resolve("offer", Some(saved), true).unwrap_err();
        assert!(error.contains("cannot be used"), "{error}");
        assert_eq!(storage_key("offer"), "template/offer");
    }

    #[test]
    fn marks_are_replaced_and_missing_values_collected() {
        let mut missing = Vec::new();
        let line = parse(
            "Price: {{price}} EUR, net {{ price_net }} ({{ record.id }}, {{ record.fingerprint }})",
        )
        .unwrap();
        assert_eq!(
            fill(&line, &sample(), "-", &mut missing),
            "Price: 122,99 EUR, net - (rec-1, 0123456789abcdef)"
        );
        assert_eq!(missing, ["price_net"]);
        let all = parse("All: {{ record.values }}").unwrap();
        assert_eq!(
            fill(&all, &sample(), "-", &mut missing),
            "All: title: Łożysko 6204\nprice: 122,99"
        );
    }

    #[test]
    fn a_body_is_parsed_into_blocks() {
        let body = "\n\nIntro {{ title }}\nsecond line\n\n\n# Details\n## More\n---\n| Field | Value |\n|---|:---:|---:|\n| SKU | {{ sku }} | x |\n\n{{ record.values }}\n\n";
        assert_eq!(
            blocks(body).unwrap(),
            [
                Block::Paragraph(vec![
                    vec![text("Intro "), mark("title")],
                    vec![text("second line")]
                ]),
                Block::Gap,
                Block::Heading {
                    level: 1,
                    text: vec![text("Details")]
                },
                Block::Heading {
                    level: 2,
                    text: vec![text("More")]
                },
                Block::Rule,
                Block::Table {
                    header: Some(vec![vec![text("Field")], vec![text("Value")]]),
                    aligns: vec![CellAlign::Left, CellAlign::Center, CellAlign::Right],
                    rows: vec![vec![vec![text("SKU")], vec![mark("sku")], vec![text("x")]]],
                },
                Block::Gap,
                Block::AllValues,
            ]
        );
    }

    #[test]
    fn a_table_without_a_separator_has_no_header() {
        let parsed = blocks("| a | b |\n| c | d |").unwrap();
        let [
            Block::Table {
                header,
                aligns,
                rows,
            },
        ] = parsed.as_slice()
        else {
            panic!("{parsed:?}");
        };
        assert!(header.is_none());
        assert_eq!(aligns.len(), 2);
        assert_eq!(rows.len(), 2);
    }

    #[test]
    fn validation_rejects_bad_marks_and_bounds() {
        assert!(
            template("{{ title }}", "Price {{ price }}")
                .validate()
                .is_ok()
        );
        assert!(template("", "x").validate().is_ok());
        assert!(
            template("{{ title }}", "Price {{ price")
                .validate()
                .is_err()
        );
        assert!(
            template("{{ title }}", "{{ Price Gross }}")
                .validate()
                .is_err()
        );
        assert!(template("{{ title }}", "| {{ Bad }} |").validate().is_err());
        assert!(template("{{ record.values }}", "body").validate().is_err());
        assert!(template("{{ title }}", "  ").validate().is_err());
        assert!(template("a\nb", "x").validate().is_err());
        assert!(template("", &"|a".repeat(9)).validate().is_err());
        assert!(template("", &"{{ a }} ".repeat(61)).validate().is_err());
        let mut saved = template("", "x");
        saved.attach_to = Some("datasheet".into());
        assert!(saved.validate().is_ok());
        saved.attach_to = Some("Data Sheet".into());
        assert!(saved.validate().is_err());
        let mut bad_id = template("", "x");
        bad_id.id = "Bad ID".into();
        assert!(bad_id.validate().is_err());

        let twice = [template("", "x"), template("", "y")];
        assert!(validate_all(&twice).unwrap_err().contains("sheet"));
    }

    #[test]
    fn references_list_codes_and_whether_all_values_print() {
        let (codes, all) = template(
            "{{ title }}",
            "{{ record.values }}\n| {{ price_net }} | {{ record.id }} |\n# {{ brand }}",
        )
        .references();
        assert_eq!(
            codes.into_iter().collect::<Vec<_>>(),
            ["brand", "price_net", "title"]
        );
        assert!(all);
        assert!(!template("", "{{ sku }}").references().1);
    }
}
