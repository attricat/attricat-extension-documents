//! Document templates. A template has a one-line title, in which
//! `{{ attribute_code }}` marks are replaced with a record's saved values,
//! and content: a tree of [`Block`]s (headings, paragraphs, rules, tables,
//! every saved value, columns side by side and boxes) whose text holds
//! [`Inline`] fields.
//!
//! Templates saved by Documents 0.6.0 and earlier have a text body instead,
//! which [`blocks`] reads into the same tree:
//!
//! ```text
//! # Heading            ## Smaller heading
//! ---                  a horizontal rule
//! | Field | Value |    a table row; `|---|---:|` under the first row makes
//! |---|---:|           it a header, and `---:` aligns a column right
//! {{ record.values }}  on a line of its own: every saved value, as a table
//! ```
//!
//! Templates belong to a blueprint. The extension's Templates application
//! keeps each one in the extension's storage under [`storage_key`], and a
//! run uses the templates of its records' blueprint ([`resolve`]). A run
//! pins its template when it starts, so it renders the template as it was
//! then.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

pub const MAX_TEMPLATES: usize = 12;
const MAX_NAME_CHARS: usize = 60;
const MAX_TITLE_CHARS: usize = 200;
const MAX_BODY_CHARS: usize = 4000;
/// The text of a template's content, fields excluded.
const MAX_TEXT_CHARS: usize = 8000;
const MAX_BLOCKS: usize = 300;
const MAX_MARKS: usize = 100;
const MAX_COLUMNS: usize = 8;
/// Columns side by side, and the relative width each may take.
const MAX_SIDE_BY_SIDE: usize = 3;
const MAX_WIDTH: u8 = 4;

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
    /// A template's content as text, from Documents 0.6.0 and earlier; used
    /// only when it has no `content`.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content: Option<Vec<Block>>,
    #[serde(default)]
    pub page_size: PageFormat,
    /// The code of a file attribute that keeps each record's document, when
    /// documents are generated as separate PDFs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attach_to: Option<String>,
}

/// The storage keys of the templates saved for a blueprint start with this.
pub fn blueprint_prefix(blueprint_id: &str) -> String {
    format!("templates/{blueprint_id}/")
}

/// The storage key a blueprint's template is saved under.
pub fn storage_key(blueprint_id: &str, id: &str) -> String {
    format!("{}{id}", blueprint_prefix(blueprint_id))
}

/// The storage keys of templates saved before templates belonged to a
/// blueprint (Documents 0.5.0 and earlier) start with this.
pub const LEGACY_PREFIX: &str = "template/";

/// The storage key a template without a blueprint is saved under.
pub fn legacy_key(id: &str) -> String {
    format!("{LEGACY_PREFIX}{id}")
}

/// What storage holds under one prefix: the template saved there with the
/// ID a run names, and whether any template is saved there at all.
#[derive(Clone, Debug, Default)]
pub struct Stored {
    pub template: Option<Template>,
    pub any: bool,
}

/// The templates every installation starts with.
pub fn builtins() -> Vec<Template> {
    serde_json::from_str(include_str!("../../../templates/builtins.json"))
        .expect("the built-in templates parse")
}

/// The template with the ID `id` that a run for a blueprint uses. The
/// templates saved for the blueprint apply; until it has any, the ones saved
/// without a blueprint do; until there are any of those, the built-in ones.
/// The template is validated.
pub fn resolve(id: &str, blueprint: Stored, legacy: Stored) -> Result<Template, String> {
    let template = if blueprint.any {
        blueprint.template
    } else if legacy.any {
        legacy.template
    } else {
        builtins().into_iter().find(|template| template.id == id)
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

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CellAlign {
    #[default]
    Left,
    Center,
    Right,
}

/// A piece of a line: text, or a field that prints a record's value.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Inline {
    Text {
        text: String,
    },
    /// An attribute code or a `record.*` name.
    Field {
        code: String,
    },
}

pub type Line = Vec<Inline>;

/// One piece of a template's layout.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Block {
    Heading {
        level: u8,
        text: Line,
    },
    /// Lines that follow one another; each starts a new line on the page.
    /// A paragraph whose lines are all empty leaves a gap.
    Paragraph {
        lines: Vec<Line>,
    },
    Rule,
    /// Rows of cells. With `header`, the first row is the header, repeated
    /// on each page the table continues on.
    Table {
        #[serde(default)]
        header: bool,
        aligns: Vec<CellAlign>,
        rows: Vec<Vec<Line>>,
    },
    /// Every saved value, as a table of codes and values.
    Values,
    /// Columns side by side, each `widths[i]` parts of the width.
    Columns {
        widths: Vec<u8>,
        columns: Vec<Vec<Block>>,
    },
    /// Blocks inside a frame and/or on a tinted background.
    Box {
        #[serde(default)]
        border: bool,
        #[serde(default)]
        fill: bool,
        content: Vec<Block>,
    },
}

fn inlines(parts: Vec<Part>) -> Line {
    parts
        .into_iter()
        .map(|part| match part {
            Part::Text(text) => Inline::Text { text },
            Part::Mark(code) => Inline::Field { code },
        })
        .collect()
}

fn line(text: &str) -> Result<Line, String> {
    parse(text).map(inlines)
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

/// Reads a text body (Documents 0.6.0 and earlier) into blocks, with every
/// mark checked. A blank line ends a paragraph, as in the editor: the space
/// between blocks is the layout's.
pub fn blocks(body: &str) -> Result<Vec<Block>, String> {
    let mut blocks: Vec<Block> = Vec::new();
    // Whether the last block is a paragraph that the next line continues.
    let mut open = false;
    let lines: Vec<&str> = body.lines().map(str::trim).collect();
    let mut index = 0;
    while index < lines.len() {
        let text = lines[index];
        index += 1;
        let continues = std::mem::take(&mut open);
        if text.is_empty() {
            continue;
        } else if let Some(text) = text.strip_prefix("## ") {
            blocks.push(Block::Heading {
                level: 2,
                text: line(text.trim())?,
            });
        } else if let Some(text) = text.strip_prefix("# ") {
            blocks.push(Block::Heading {
                level: 1,
                text: line(text.trim())?,
            });
        } else if text.len() >= 3 && text.bytes().all(|b| b == b'-') {
            blocks.push(Block::Rule);
        } else if text.starts_with('|') {
            let mut rows: Vec<Vec<Line>> = Vec::new();
            let mut header = false;
            let mut aligns = Vec::new();
            let mut row_index = index - 1;
            while row_index < lines.len() && lines[row_index].starts_with('|') {
                let text = lines[row_index];
                match separator(text) {
                    Some(found) if rows.len() == 1 && !header => {
                        header = true;
                        aligns = found;
                    }
                    Some(_) => {}
                    None => rows.push(
                        cells(text)
                            .into_iter()
                            .map(line)
                            .collect::<Result<_, _>>()?,
                    ),
                }
                row_index += 1;
            }
            index = row_index;
            let columns = rows.iter().map(Vec::len).max().unwrap_or_default();
            if columns > MAX_COLUMNS {
                return Err(format!("A table has at most {MAX_COLUMNS} columns."));
            }
            for row in &mut rows {
                row.resize(columns, Vec::new());
            }
            aligns.resize(columns, CellAlign::Left);
            if !rows.is_empty() {
                blocks.push(Block::Table {
                    header,
                    aligns,
                    rows,
                });
            }
        } else {
            let parts = line(text)?;
            if parts
                == [Inline::Field {
                    code: RECORD_VALUES.into(),
                }]
            {
                blocks.push(Block::Values);
            } else {
                match blocks.last_mut() {
                    Some(Block::Paragraph { lines }) if continues => lines.push(parts),
                    _ => blocks.push(Block::Paragraph { lines: vec![parts] }),
                }
                open = true;
            }
        }
    }
    Ok(blocks)
}

/// Every block in `blocks` and inside them, outermost first.
pub fn walk(blocks: &[Block]) -> Vec<&Block> {
    let mut all = Vec::new();
    for block in blocks {
        all.push(block);
        match block {
            Block::Columns { columns, .. } => {
                for column in columns {
                    all.extend(walk(column));
                }
            }
            Block::Box { content, .. } => all.extend(walk(content)),
            _ => {}
        }
    }
    all
}

/// The lines of a block's own text, not of the blocks inside it.
fn lines_of(block: &Block) -> Vec<&Line> {
    match block {
        Block::Heading { text, .. } => vec![text],
        Block::Paragraph { lines } => lines.iter().collect(),
        Block::Table { rows, .. } => rows.iter().flatten().collect(),
        _ => Vec::new(),
    }
}

fn codes_in(line: &Line) -> impl Iterator<Item = &str> {
    line.iter().filter_map(|inline| match inline {
        Inline::Field { code } => Some(code.as_str()),
        Inline::Text { .. } => None,
    })
}

fn marks_of(block: &Block) -> Vec<&str> {
    let mut marks: Vec<&str> = lines_of(block).into_iter().flat_map(codes_in).collect();
    if matches!(block, Block::Values) {
        marks.push(RECORD_VALUES);
    }
    marks
}

/// Checks a tree of blocks: its size, its fields, and how blocks nest.
/// Columns are not put in columns, nor boxes in boxes.
fn check_blocks(blocks: &[Block], in_columns: bool, in_box: bool) -> Result<(), String> {
    for block in blocks {
        for line in lines_of(block) {
            for inline in line {
                if let Inline::Field { code } = inline
                    && !(valid_code(code)
                        || matches!(
                            code.as_str(),
                            RECORD_ID | RECORD_FINGERPRINT | RECORD_VALUES
                        ))
                {
                    return Err(format!("`{code}` is not an attribute code."));
                }
            }
        }
        match block {
            Block::Heading { level, .. } if !matches!(level, 1 | 2) => {
                return Err("Headings are level 1 or 2.".into());
            }
            Block::Table { aligns, rows, .. } => {
                let columns = aligns.len();
                if !(1..=MAX_COLUMNS).contains(&columns) {
                    return Err(format!("A table has 1-{MAX_COLUMNS} columns."));
                }
                if rows.is_empty() || rows.iter().any(|row| row.len() != columns) {
                    return Err("Every row of a table has a cell for each column.".into());
                }
            }
            Block::Columns { widths, columns } => {
                if in_columns {
                    return Err("Columns cannot be put inside columns.".into());
                }
                if !(2..=MAX_SIDE_BY_SIDE).contains(&columns.len())
                    || widths.len() != columns.len()
                    || widths.iter().any(|width| !(1..=MAX_WIDTH).contains(width))
                {
                    return Err(format!(
                        "Columns are 2-{MAX_SIDE_BY_SIDE} side by side, each 1-{MAX_WIDTH} parts wide."
                    ));
                }
                for column in columns {
                    check_blocks(column, true, in_box)?;
                }
            }
            Block::Box { content, .. } => {
                if in_box {
                    return Err("Boxes cannot be put inside boxes.".into());
                }
                check_blocks(content, in_columns, true)?;
            }
            _ => {}
        }
    }
    Ok(())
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
        let content = match &self.content {
            Some(content) => content.clone(),
            None => {
                if self.body.trim().is_empty() || self.body.chars().count() > MAX_BODY_CHARS {
                    return Err(format!("The body is 1-{MAX_BODY_CHARS} characters."));
                }
                blocks(&self.body).map_err(|error| format!("Body: {error}"))?
            }
        };
        if content.is_empty() {
            return Err("The template has no content.".into());
        }
        check_blocks(&content, false, false)?;
        let all = walk(&content);
        if all.len() > MAX_BLOCKS {
            return Err(format!("A template has at most {MAX_BLOCKS} blocks."));
        }
        let text: usize = all
            .iter()
            .flat_map(|block| lines_of(block))
            .flatten()
            .map(|inline| match inline {
                Inline::Text { text } => text.chars().count(),
                Inline::Field { .. } => 0,
            })
            .sum();
        if text > MAX_TEXT_CHARS {
            return Err(format!(
                "A template has at most {MAX_TEXT_CHARS} characters of text."
            ));
        }
        let marks = title
            .iter()
            .filter(|part| matches!(part, Part::Mark(_)))
            .count()
            + all.iter().map(|block| marks_of(block).len()).sum::<usize>();
        if marks > MAX_MARKS {
            return Err(format!("A template has at most {MAX_MARKS} marks."));
        }
        Ok(())
    }

    /// The template's content: its blocks, or its text body read as blocks.
    /// Empty when a body does not parse; [`Template::validate`] says why.
    pub fn layout(&self) -> Vec<Block> {
        match &self.content {
            Some(content) => content.clone(),
            None => blocks(&self.body).unwrap_or_default(),
        }
    }

    /// The attribute codes the template's marks name, and whether it prints
    /// every saved value.
    pub fn references(&self) -> (BTreeSet<String>, bool) {
        let mut codes = BTreeSet::new();
        let mut all = false;
        let layout = self.layout();
        let title = parse(&self.title).unwrap_or_default();
        let title_marks = title.iter().filter_map(|part| match part {
            Part::Mark(name) => Some(name.as_str()),
            Part::Text(_) => None,
        });
        for name in title_marks.chain(walk(&layout).into_iter().flat_map(marks_of)) {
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
            content: None,
            page_size: PageFormat::A4,
            attach_to: None,
        }
    }

    fn text(value: &str) -> Inline {
        Inline::Text { text: value.into() }
    }

    fn mark(value: &str) -> Inline {
        Inline::Field { code: value.into() }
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
        assert!(matches!(&blocks[1], Block::Paragraph { lines } if lines.len() == 2));
        assert!(matches!(&blocks[2], Block::Rule));
        assert!(matches!(
            &blocks[3],
            Block::Table { header: true, aligns, rows }
                if aligns == &[CellAlign::Left, CellAlign::Right] && rows.len() == 2
        ));
        assert!(matches!(blocks.last(), Some(Block::Values)));
    }

    #[test]
    fn a_blueprint_uses_its_own_templates_first() {
        let mut saved = template("", "{{ price }}");
        saved.id = "offer".into();
        let found = |template: &Template| Stored {
            template: Some(template.clone()),
            any: true,
        };
        let others = Stored {
            template: None,
            any: true,
        };
        let none = Stored::default;
        assert_eq!(resolve("offer", found(&saved), none()).unwrap(), saved);
        // Once the blueprint has templates, nothing else applies to it.
        assert!(resolve("summary", others.clone(), found(&saved)).is_err());
        assert!(resolve("offer", others.clone(), found(&saved)).is_err());
        // Before that, the templates saved without a blueprint do.
        assert_eq!(resolve("offer", none(), found(&saved)).unwrap(), saved);
        assert!(resolve("summary", none(), others.clone()).is_err());
        // Before there are any of those either, the built-ins do.
        assert_eq!(resolve("summary", none(), none()).unwrap().id, "summary");
        assert!(resolve("offer", none(), none()).is_err());
        // A stored template answers only to its own ID, and must be valid.
        assert!(resolve("other", found(&saved), none()).is_err());
        saved.body = "{{ Not A Code }}".into();
        let error = resolve("offer", found(&saved), none()).unwrap_err();
        assert!(error.contains("cannot be used"), "{error}");
        assert_eq!(storage_key("b-1", "offer"), "templates/b-1/offer");
        assert_eq!(legacy_key("offer"), "template/offer");
        // Neither kind of key starts with the other's prefix.
        assert!(!storage_key("b-1", "offer").starts_with(LEGACY_PREFIX));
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
        let body = "\n\nIntro {{ title }}\nsecond line\n\n\n# Details\n## More\n---\n| Field | Value |\n|---|:---:|---:|\n| SKU | {{ sku }} | x |\n\n{{ record.values }}\n\nafter\n\nagain";
        assert_eq!(
            blocks(body).unwrap(),
            [
                Block::Paragraph {
                    lines: vec![
                        vec![text("Intro "), mark("title")],
                        vec![text("second line")]
                    ]
                },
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
                    header: true,
                    aligns: vec![CellAlign::Left, CellAlign::Center, CellAlign::Right],
                    rows: vec![
                        vec![vec![text("Field")], vec![text("Value")], vec![]],
                        vec![vec![text("SKU")], vec![mark("sku")], vec![text("x")]]
                    ],
                },
                Block::Values,
                // A blank line ends a paragraph.
                Block::Paragraph {
                    lines: vec![vec![text("after")]]
                },
                Block::Paragraph {
                    lines: vec![vec![text("again")]]
                },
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
        assert!(!header);
        assert_eq!(aligns.len(), 2);
        assert_eq!(rows.len(), 2);
    }

    #[test]
    fn content_is_checked_like_a_body() {
        let mut layout = template("", "");
        let check = |layout: &mut Template, json: &str| {
            layout.content = Some(serde_json::from_str(json).unwrap());
            layout.validate()
        };
        let ok = r#"[{"type": "columns", "widths": [1, 1], "columns": [
            [{"type": "box", "border": true, "content": [{"type": "paragraph", "lines": [[{"type": "field", "code": "sku"}]]}]}],
            [{"type": "values"}]]}]"#;
        check(&mut layout, ok).unwrap();
        assert_eq!(
            layout.references().0.into_iter().collect::<Vec<_>>(),
            ["sku"]
        );
        assert!(layout.references().1);
        for bad in [
            r#"[]"#,
            r#"[{"type": "heading", "level": 3, "text": []}]"#,
            r#"[{"type": "paragraph", "lines": [[{"type": "field", "code": "Bad Code"}]]}]"#,
            r#"[{"type": "columns", "widths": [1], "columns": [[]]}]"#,
            r#"[{"type": "columns", "widths": [1, 5], "columns": [[], []]}]"#,
            r#"[{"type": "columns", "widths": [1, 1], "columns": [[{"type": "columns", "widths": [1, 1], "columns": [[], []]}], []]}]"#,
            r#"[{"type": "box", "content": [{"type": "box", "content": []}]}]"#,
            r#"[{"type": "table", "aligns": ["left"], "rows": [[[], []]]}]"#,
        ] {
            assert!(check(&mut layout, bad).is_err(), "{bad}");
        }
        // Content wins over a body.
        layout.body = "{{ Not A Code }}".into();
        check(&mut layout, ok).unwrap();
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
        assert!(template("", &"{{ a }} ".repeat(101)).validate().is_err());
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
