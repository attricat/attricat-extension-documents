//! The interactive `generate-documents` operation: one PDF per selected
//! record, a ZIP archive of them, or one combined PDF.
//!
//! Each `process-batch` performs one small step and returns a checkpoint
//! that fully determines the next one, so a batch replayed with the same
//! batch key appends identical bytes and repeats the same annotation intent
//! keys. A record's values are captured once and never read again, so an
//! edit made during the run cannot change a retried document.
//!
//! A template may name a file attribute to keep documents in. A run that
//! generates separate PDFs then attaches each record's finished file to
//! that record with `files.attach.v1`, as the person who started the run.
//! A refused attachment is that record's failure, never the run's.
//!
//! Documents are set by the render service the installation configures
//! ([`crate::service`]): each record's document is a job sent to it, and a
//! combined PDF one job holding every record's document. A run waits for a
//! job between batches (`resume_after_ms`) rather than inside one.
//!
//! An output takes at most 65,536 bytes in one batch. A piece that is
//! larger is built again in the following batches, which append the rest
//! of it from `Checkpoint::offset`.

use std::collections::BTreeSet;

use attricat_documents_core::template::{self, Template, Values};
use attricat_documents_core::zip::ZipState;
use attricat_documents_core::{format, render};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::attricat::host::outcomes::{Failure, Rejection};
use crate::attricat::host::{api, artifacts, attricat_data, selection};
use crate::exports::attricat::host::deferrable_operations::{BatchOutcome, OperationRequest};
use crate::service::{self, Sent, Service, Status};

const MAX_APPEND_BYTES: usize = 65_536;
/// What one record may add to the checkpoint while it waits to be rendered.
const MAX_CAPTURE_BYTES: usize = 8 * 1024;
const MAX_VALUE_CHARS: usize = 2_000;
const MAX_REASON_CHARS: usize = 120;
/// The missing codes a result lists; `missing_count` covers the rest.
const MAX_MISSING_LISTED_BYTES: usize = 120;
/// Failed records listed on the run page; the counts cover the rest.
const MAX_LISTED_FAILURES: usize = 20;
const REPORT_OUTPUT: &str = "report.json";
/// Render jobs are run outputs too; the dialog does not offer them.
const JOB_SUFFIX: &str = ".render.json";
/// How long a run waits before asking the service again, in milliseconds.
const FIRST_WAIT_MS: u64 = 500;
/// Storage keys of the templates runs pinned start with this.
const RUN_PREFIX: &str = "run/";
const GENERATED_TAG: &str = "document-generated";
const MAX_FILE_NAME_CHARS: usize = 80;

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Output {
    Individual,
    Zip,
    Combined,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    /// The ID of a template of the records' blueprint, or a built-in one.
    template: String,
    output: Output,
    /// The language of the person who started the run, such as `pl`: a
    /// batch has no viewer to ask.
    #[serde(default)]
    locale: String,
    /// The locale that person reads numbers in, such as `pl-PL`, when it
    /// is not their language's.
    #[serde(default)]
    format_locale: Option<String>,
}

/// The locales a run prints values in.
#[derive(Clone, Copy)]
struct Locales<'a> {
    /// Words such as yes and no.
    words: &'a str,
    numbers: &'a str,
}

impl<'a> From<&'a str> for Locales<'a> {
    fn from(locale: &'a str) -> Self {
        Self {
            words: locale,
            numbers: locale,
        }
    }
}

impl Input {
    fn locales(&self) -> Locales<'_> {
        Locales {
            words: &self.locale,
            numbers: self.format_locale.as_deref().unwrap_or(&self.locale),
        }
    }
}

#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Phase {
    #[default]
    Capture,
    Render,
    Finalize,
    Annotate,
    Report,
}

/// A record's rendering input, captured once from the run's selection.
#[derive(Clone, Deserialize, Serialize)]
struct Captured {
    record_id: String,
    position: u64,
    /// The saved values the template's marks name.
    values: Vec<(String, String)>,
    /// Every saved value, when the template prints them all.
    all: Vec<(String, String)>,
    fingerprint: String,
    read_at: String,
}

impl Values for Captured {
    fn value(&self, code: &str) -> Option<&str> {
        self.values
            .iter()
            .find(|(name, _)| name == code)
            .map(|(_, value)| value.as_str())
    }
    fn record_id(&self) -> &str {
        &self.record_id
    }
    fn fingerprint(&self) -> &str {
        &self.fingerprint
    }
    fn all(&self) -> &[(String, String)] {
        &self.all
    }
}

/// Fields skipped when empty must read back as empty: the result is part of
/// the checkpoint every later batch decodes.
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default)]
struct RecordResult {
    record_id: String,
    position: u64,
    /// `rendered`, `failed` or `skipped`.
    status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
    /// Attribute codes the template names that the record has no value
    /// for: the first few, and how many there are.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    missing_values: Vec<String>,
    #[serde(skip_serializing_if = "is_zero")]
    missing_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    output_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    artifact_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fingerprint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    read_at: Option<String>,
    /// `applied`, `already_applied`, `annotation_failed`, or absent.
    #[serde(skip_serializing_if = "Option::is_none")]
    annotation: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    annotation_error: Option<String>,
    /// The file the document became on the record, when the template saves
    /// documents to a file attribute.
    #[serde(skip_serializing_if = "Option::is_none")]
    attached_file: Option<String>,
    /// Why the document could not be saved to the record.
    #[serde(skip_serializing_if = "Option::is_none")]
    attachment_error: Option<String>,
}

fn is_zero(count: &usize) -> bool {
    *count == 0
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
struct Checkpoint {
    phase: Phase,
    cursor: String,
    exhausted: bool,
    total: u64,
    /// The context the run reads and saves in; `None` is the default one.
    context_id: Option<String>,
    pending: Option<Captured>,
    /// Bytes of the current piece that earlier batches appended.
    offset: usize,
    results: Vec<RecordResult>,
    zip: ZipState,
    /// The render job of the current record, or of the combined PDF.
    job: Option<Job>,
    /// Whether the combined job has its first document.
    combined_started: bool,
    combined_artifact: Option<String>,
    /// How long to wait before the next batch; never saved.
    #[serde(skip)]
    wait: Option<u64>,
}

/// A render job on its way through the service.
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default)]
struct Job {
    stage: JobStage,
    /// The job's finalized run output.
    artifact: Option<String>,
    /// Times it was sent; each send has its own delivery key.
    attempts: u32,
    bytes: u64,
    sha256: String,
    /// The finished document, fetched into an input artifact.
    document: Option<String>,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum JobStage {
    /// Writing the job as a run output.
    #[default]
    Write,
    Send,
    Wait,
    /// Fetching the document and writing it where it belongs.
    Collect,
}

/// Where a job stands after a step: still going, its document in hand, or
/// failed with a reason for the person.
enum Progress {
    Going,
    Document(Vec<u8>),
    Failed(String),
}

fn parse(value: &str, label: &str) -> Result<Value, String> {
    serde_json::from_str(value).map_err(|_| format!("host returned invalid {label}"))
}

fn truncate(text: &str, limit: usize) -> String {
    text.chars().take(limit).collect()
}

/// A saved value as text for the page. Resolved values have the shape
/// `{code: {"value": ..., "source_context": ...}}`.
fn scalar_text(value: &Value, locale: Locales) -> Option<String> {
    match value {
        Value::String(text) if !text.trim().is_empty() => Some(text.trim().to_owned()),
        Value::Number(number) => Some(format::number(&number.to_string(), locale.numbers)),
        Value::Bool(flag) => Some(format::boolean(*flag, locale.words).to_owned()),
        Value::Array(items) => {
            let parts: Vec<String> = items
                .iter()
                .filter_map(|item| scalar_text(item, locale))
                .collect();
            (!parts.is_empty()).then(|| parts.join(", "))
        }
        _ => None,
    }
}

/// Captures the values the template's marks name, and every saved value
/// when it prints them all, within the checkpoint's budget.
fn capture<'a>(
    member: &Value,
    read_at: &str,
    template: &Template,
    locale: impl Into<Locales<'a>>,
) -> Captured {
    let locale = locale.into();
    let (codes, all_values): (BTreeSet<String>, bool) = template.references();
    let mut values = Vec::new();
    let mut all = Vec::new();
    let mut bytes = 0;
    if let Some(saved) = member["values"].as_object() {
        for (code, entry) in saved {
            let raw = entry.get("value").unwrap_or(entry);
            let Some(text) = scalar_text(raw, locale) else {
                continue;
            };
            let text = truncate(&text, MAX_VALUE_CHARS);
            let size = code.len() + text.len();
            if bytes + size > MAX_CAPTURE_BYTES {
                continue;
            }
            if codes.contains(code) {
                bytes += size;
                values.push((code.clone(), text.clone()));
            }
            if all_values && bytes + size <= MAX_CAPTURE_BYTES {
                bytes += size;
                all.push((code.clone(), text));
            }
        }
    }
    let record_id = member["record_id"].as_str().unwrap_or_default().to_owned();
    let canonical = json!({
        "record_id": record_id,
        "updated_at": member["updated_at"],
        "values": values,
        "all": all,
    });
    Captured {
        // Half the digest is plenty to tell two captures apart, and the
        // checkpoint carries it for every record.
        fingerprint: format!("{:x}", Sha256::digest(canonical.to_string().as_bytes()))[..32]
            .to_owned(),
        record_id,
        position: member["position"].as_u64().unwrap_or_default(),
        values,
        all,
        read_at: read_at.to_owned(),
    }
}

/// A record fails, reported but never fatal to the run, when the template
/// names values and the record has none of them saved.
fn validate(template: &Template, captured: &Captured) -> Result<(), String> {
    let (codes, all) = template.references();
    let names_values = !codes.is_empty() || all;
    if names_values && captured.values.is_empty() && captured.all.is_empty() {
        return Err(format!(
            "The record has none of the values the template \"{}\" prints.",
            template.name
        ));
    }
    Ok(())
}

fn rejected(code: &str, message: impl Into<String>) -> Failure {
    Failure::Rejected(Rejection {
        code: code.into(),
        message: message.into(),
        record_id: None,
        connection: None,
    })
}

/// The storage key a run keeps its template under.
fn run_key(request: &OperationRequest) -> String {
    format!("{RUN_PREFIX}{}", request.run_id)
}

/// The value stored under `key`, or `None`.
fn stored(key: &str) -> Result<Option<Value>, String> {
    let response = api::call("storage.get.v1", &json!({ "key": key }).to_string())?;
    let response = parse(&response, "storage entry")?;
    Ok((!response.is_null()).then(|| response["value"].clone()))
}

fn decode_template(value: Value) -> Result<Template, String> {
    serde_json::from_value(value).map_err(|_| "A saved template is not valid.".to_owned())
}

/// The blueprint of the run's records.
fn run_blueprint() -> Result<String, String> {
    let described = parse(&selection::describe()?, "selection")?;
    described["blueprint_id"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "The run's selection names no blueprint.".to_owned())
}

/// The template saved under `key`, and whether any is saved under `prefix`.
fn stored_under(key: &str, prefix: &str) -> Result<template::Stored, String> {
    let template = stored(key)?.map(decode_template).transpose()?;
    let any = template.is_some() || {
        let page = json!({ "prefix": prefix, "limit": 1 });
        let response = api::call("storage.list.v1", &page.to_string())?;
        let response = parse(&response, "storage page")?;
        response["entries"]
            .as_array()
            .is_some_and(|entries| !entries.is_empty())
    };
    Ok(template::Stored { template, any })
}

/// The template the request names, as it is saved now for the blueprint of
/// the run's records (see [`template::resolve`]). The blueprint comes from
/// the run's selection, never from the request.
fn current_template(input: &Input) -> Result<Template, String> {
    let blueprint_id = run_blueprint()?;
    let blueprint = stored_under(
        &template::storage_key(&blueprint_id, &input.template),
        &template::blueprint_prefix(&blueprint_id),
    )?;
    let legacy = if blueprint.any {
        template::Stored::default()
    } else {
        stored_under(
            &template::legacy_key(&input.template),
            template::LEGACY_PREFIX,
        )?
    };
    template::resolve(&input.template, blueprint, legacy)
}

/// Pins the run's template: later batches render this copy, so an edit
/// made while the run goes on cannot change its documents.
fn pin_template(request: &OperationRequest, input: &Input) -> Result<Template, String> {
    let template = current_template(input)?;
    let entry = json!({ "key": run_key(request), "value": template });
    api::call("storage.set.v1", &entry.to_string())?;
    Ok(template)
}

/// The template the run pinned when it started.
fn load_template(request: &OperationRequest, input: &Input) -> Result<Template, String> {
    match stored(&run_key(request))? {
        Some(value) => {
            let template = decode_template(value)?;
            template.validate().map_err(|error| {
                format!("The template \"{}\" cannot be used. {error}", template.name)
            })?;
            Ok(template)
        }
        // `prepare` pins it before the first batch; this covers a run that
        // lost its copy.
        None => pin_template(request, input),
    }
}

fn document_name(template: &Template, position: u64) -> String {
    format!("{}-{}.pdf", template.id, position + 1)
}

fn zip_name(template: &Template) -> String {
    format!("{}.zip", template.id)
}

fn combined_name(template: &Template) -> String {
    format!("{}.pdf", template.id)
}

fn job_name(template: &Template, position: Option<u64>) -> String {
    match position {
        Some(position) => format!("{}-{}{JOB_SUFFIX}", template.id, position + 1),
        None => format!("{}{JOB_SUFFIX}", template.id),
    }
}

/// The key a job has at the service: unique to the run and the record.
fn job_key(request: &OperationRequest, position: Option<u64>) -> String {
    match position {
        Some(position) => format!("{}-{}", request.run_id, position + 1),
        None => format!("{}-combined", request.run_id),
    }
}

/// Moves a job on by one step. `bytes` is what [`JobStage::Write`] appends
/// to the job's run output before finalizing it; a document comes back
/// once it is fetched.
#[allow(clippy::too_many_arguments)]
fn advance(
    request: &OperationRequest,
    service: &Service,
    job: &mut Job,
    name: &str,
    key: &str,
    bytes: impl FnOnce() -> Vec<u8>,
    offset: &mut usize,
    wait: &mut Option<u64>,
) -> Result<Progress, String> {
    match job.stage {
        JobStage::Write => {
            if append(
                name,
                "application/json",
                &request.batch_key,
                &bytes(),
                offset,
            )? {
                job.artifact = Some(artifacts::finalize_output(name)?);
                job.stage = JobStage::Send;
            }
        }
        JobStage::Send => {
            let artifact = job.artifact.clone().ok_or("the job has no artifact")?;
            match service.submit(key, &artifact, job.attempts)? {
                Sent::Accepted => {
                    job.stage = JobStage::Wait;
                    *wait = Some(FIRST_WAIT_MS);
                }
                Sent::Later(ms) => {
                    job.attempts += 1;
                    *wait = Some(ms);
                }
                Sent::Refused(reason) => return Ok(Progress::Failed(reason)),
            }
        }
        JobStage::Wait => match service.status(key)? {
            Status::Pending(ms) => *wait = Some(ms),
            Status::Done { bytes, sha256 } => {
                if bytes > service::MAX_DOCUMENT_BYTES {
                    return Ok(Progress::Failed(
                        "The document is larger than 16 MiB.".into(),
                    ));
                }
                job.bytes = bytes;
                job.sha256 = sha256;
                job.stage = JobStage::Collect;
            }
            Status::Failed(reason) => return Ok(Progress::Failed(reason)),
            Status::Missing => {
                job.attempts += 1;
                job.stage = JobStage::Send;
            }
        },
        JobStage::Collect => {
            if job.document.is_none() {
                match service.fetch(key, job.bytes, &job.sha256)? {
                    Some(document) => job.document = Some(document),
                    None => {
                        *wait = Some(5_000);
                        return Ok(Progress::Going);
                    }
                }
            }
            let document = job.document.clone().unwrap_or_default();
            return Ok(Progress::Document(service::read_input(&document)?));
        }
    }
    Ok(Progress::Going)
}

/// The part of `piece` this batch appends, given what earlier batches
/// wrote, and whether that completes the piece.
fn next_slice(length: usize, offset: usize) -> (std::ops::Range<usize>, bool) {
    let start = offset.min(length);
    let end = (start + MAX_APPEND_BYTES).min(length);
    (start..end, end == length)
}

/// Appends the part of `piece` that fits in this batch. Returns whether the
/// whole piece is now written; `offset` is then back at zero.
fn append(
    name: &str,
    media_type: &str,
    batch_key: &str,
    piece: &[u8],
    offset: &mut usize,
) -> Result<bool, String> {
    let (range, done) = next_slice(piece.len(), *offset);
    *offset = if done { 0 } else { range.end };
    if !range.is_empty() {
        artifacts::append_output(name, media_type, batch_key, &piece[range])?;
    }
    Ok(done)
}

/// The next record, or what comes after the last one.
fn next_record(checkpoint: &mut Checkpoint, output: Output) {
    checkpoint.pending = None;
    checkpoint.job = None;
    checkpoint.offset = 0;
    checkpoint.phase = if checkpoint.exhausted {
        after_capture(checkpoint, output)
    } else {
        Phase::Capture
    };
}

/// Records the run's one output (a ZIP or a combined PDF) on the records it
/// holds, then annotates them.
fn finished_output(checkpoint: &mut Checkpoint, name: &str, artifact_id: String) {
    for result in checkpoint
        .results
        .iter_mut()
        .filter(|item| item.status == "rendered")
    {
        result.artifact_id = Some(artifact_id.clone());
        result.output_name = Some(name.to_owned());
    }
    checkpoint.combined_artifact = Some(artifact_id);
    checkpoint.offset = 0;
    checkpoint.phase = Phase::Annotate;
}

/// Applies the generated-document annotation. A rejected intent is recorded
/// as a bookkeeping failure rather than reported as success.
fn annotate(
    request: &OperationRequest,
    input: &Input,
    results: &mut [RecordResult],
    indexes: &[usize],
    artifact_id: &str,
) {
    if indexes.is_empty() {
        return;
    }
    let intents: Vec<Value> = indexes
        .iter()
        .map(|index| {
            let result = &results[*index];
            json!({
                "kind": "annotate",
                "intent_key": format!("doc-{}-{}", request.run_id, result.record_id),
                "record_id": result.record_id,
                "add_tags": [GENERATED_TAG],
                "set_metadata": {"last_document": {
                    "template": input.template,
                    "output": input.output,
                    "run_id": request.run_id,
                    "artifact_id": artifact_id,
                    "file_id": result.attached_file,
                    "fingerprint": result.fingerprint,
                    "generated_at": result.read_at,
                }}
            })
        })
        .collect();
    let batch = json!({"operation": "batch", "batch": {
        "batch_key": request.batch_key,
        "dry_run": false,
        "intents": intents,
    }});
    let outcomes = attricat_data::batch(&batch.to_string())
        .and_then(|response| parse(&response, "annotation outcome"));
    for (offset, index) in indexes.iter().enumerate() {
        let result = &mut results[*index];
        match &outcomes {
            Ok(outcomes) => match outcomes[offset]["status"].as_str() {
                Some(status @ ("applied" | "already_applied")) => {
                    result.annotation = Some(status.to_owned());
                }
                _ => {
                    result.annotation = Some("annotation_failed".into());
                    result.annotation_error = outcomes[offset]["error"]
                        .as_str()
                        .map(|error| truncate(error, MAX_REASON_CHARS));
                }
            },
            Err(error) => {
                result.annotation = Some("annotation_failed".into());
                result.annotation_error = Some(truncate(error, MAX_REASON_CHARS));
            }
        }
    }
}

fn after_capture(checkpoint: &Checkpoint, output: Output) -> Phase {
    let rendered = checkpoint
        .results
        .iter()
        .any(|item| item.status == "rendered");
    if output != Output::Individual && rendered {
        Phase::Finalize
    } else {
        Phase::Report
    }
}

/// A rendered record whose document was not saved to it, or that could not
/// be tagged, counts as failed: the person has something to look at.
fn incomplete(item: &RecordResult) -> bool {
    item.annotation.as_deref() == Some("annotation_failed") || item.attachment_error.is_some()
}

/// The name a document gets on a record: its title, as a file name. The
/// host replaces path separators.
fn file_name(title: &str) -> String {
    let name: String = title
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(MAX_FILE_NAME_CHARS)
        .collect();
    match name.trim().trim_matches('.') {
        "" => "document.pdf".into(),
        name => format!("{name}.pdf"),
    }
}

/// Saves a finished output to a record's file attribute. Attaching the same
/// bytes under the same name again changes nothing, so a replayed batch
/// attaches once. Returns the file's ID.
fn attach(
    record_id: &str,
    attribute_code: &str,
    context_id: Option<&str>,
    artifact_id: &str,
    filename: &str,
) -> Result<String, String> {
    let request = json!({
        "record_id": record_id,
        "attribute_code": attribute_code,
        "context_id": context_id,
        "artifact_id": artifact_id,
        "filename": filename,
    });
    let response = api::call("files.attach.v1", &request.to_string())?;
    let response = parse(&response, "attached file")?;
    response["file"]["id"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "host returned no attached file".to_owned())
}

fn progress(checkpoint: &Checkpoint) -> String {
    let count = |predicate: &dyn Fn(&RecordResult) -> bool| {
        checkpoint
            .results
            .iter()
            .filter(|item| predicate(item))
            .count()
    };
    let failures: Vec<Value> = checkpoint
        .results
        .iter()
        .filter(|item| item.status == "failed" || incomplete(item))
        .take(MAX_LISTED_FAILURES)
        .map(|item| {
            let message = item
                .reason
                .as_ref()
                .or(item.attachment_error.as_ref())
                .or(item.annotation_error.as_ref());
            json!({
                "record_id": item.record_id,
                "outcome": "failed",
                "message": message,
            })
        })
        .collect();
    json!({
        "completed": checkpoint.results.len(),
        "total": checkpoint.total.max(1),
        "outcome": {
            "succeeded": count(&|item| item.status == "rendered" && !incomplete(item)),
            "failed": count(&|item| item.status == "failed" || incomplete(item)),
            "skipped": count(&|item| item.status == "skipped"),
        },
        "results": failures,
    })
    .to_string()
}

fn rendered_result(captured: &Captured, name: &str, missing: Vec<String>) -> RecordResult {
    let missing_count = missing.len();
    let mut listed = 0;
    let missing: Vec<String> = missing
        .into_iter()
        .take_while(|code| {
            listed += code.len();
            listed <= MAX_MISSING_LISTED_BYTES
        })
        .collect();
    RecordResult {
        missing_count,
        record_id: captured.record_id.clone(),
        position: captured.position,
        status: "rendered".into(),
        output_name: Some(name.to_owned()),
        fingerprint: Some(captured.fingerprint.clone()),
        read_at: Some(captured.read_at.clone()),
        missing_values: missing,
        ..Default::default()
    }
}

fn step(
    request: &OperationRequest,
    input: &Input,
    template: &Template,
    checkpoint: &mut Checkpoint,
) -> Result<bool, String> {
    match checkpoint.phase {
        Phase::Capture => {
            if checkpoint.total == 0 {
                let described = parse(&selection::describe()?, "selection")?;
                checkpoint.total = described["count"].as_u64().unwrap_or_default();
                checkpoint.context_id = described["context_id"].as_str().map(str::to_owned);
            }
            let page = parse(&selection::page(&checkpoint.cursor, 1)?, "selection page")?;
            let read_at = page["read_at"].as_str().unwrap_or_default();
            if let Some(member) = page["records"].get(0) {
                let record_id = member["record_id"].as_str().unwrap_or_default().to_owned();
                let position = member["position"].as_u64().unwrap_or_default();
                match member["status"].as_str() {
                    Some("available") => {
                        let captured = capture(member, read_at, template, input.locales());
                        match validate(template, &captured) {
                            Ok(()) => {
                                checkpoint.pending = Some(captured);
                                checkpoint.offset = 0;
                                checkpoint.phase = Phase::Render;
                            }
                            Err(reason) => checkpoint.results.push(RecordResult {
                                record_id,
                                position,
                                status: "failed".into(),
                                reason: Some(reason),
                                fingerprint: Some(captured.fingerprint),
                                ..Default::default()
                            }),
                        }
                    }
                    status => checkpoint.results.push(RecordResult {
                        record_id,
                        position,
                        status: "skipped".into(),
                        reason: Some(format!("record is {}", status.unwrap_or("unavailable"))),
                        ..Default::default()
                    }),
                }
            }
            match page["next_cursor"].as_str() {
                Some(next) => checkpoint.cursor = next.to_owned(),
                None => checkpoint.exhausted = true,
            }
            if checkpoint.phase == Phase::Capture && checkpoint.exhausted {
                checkpoint.phase = after_capture(checkpoint, input.output);
            }
            Ok(false)
        }
        Phase::Render => {
            let captured = checkpoint
                .pending
                .clone()
                .ok_or("render step has no captured input")?;
            let key = &request.batch_key;
            let (markup, outcome) = render::markup(template, &captured);
            // A combined PDF is one job: each record adds its document, and
            // the Finalize phase closes and sends it.
            if input.output == Output::Combined {
                let first = !checkpoint.combined_started;
                let mut piece = if first {
                    render::JOB_START.to_owned()
                } else {
                    String::new()
                };
                piece.push_str(&render::job_piece(&markup, first));
                let name = job_name(template, None);
                if append(
                    &name,
                    "application/json",
                    key,
                    piece.as_bytes(),
                    &mut checkpoint.offset,
                )? {
                    checkpoint.combined_started = true;
                    checkpoint.results.push(rendered_result(
                        &captured,
                        &combined_name(template),
                        outcome.missing,
                    ));
                    next_record(checkpoint, input.output);
                }
                return Ok(false);
            }
            let service = Service::configured(&request.configuration)?;
            let mut job = checkpoint.job.clone().unwrap_or_default();
            let progress = advance(
                request,
                &service,
                &mut job,
                &job_name(template, Some(captured.position)),
                &job_key(request, Some(captured.position)),
                || render::job(&markup, &outcome.title),
                &mut checkpoint.offset,
                &mut checkpoint.wait,
            )?;
            checkpoint.job = Some(job);
            let bytes = match progress {
                Progress::Going => return Ok(false),
                Progress::Failed(reason) => {
                    checkpoint.results.push(RecordResult {
                        record_id: captured.record_id.clone(),
                        position: captured.position,
                        status: "failed".into(),
                        reason: Some(truncate(&reason, MAX_REASON_CHARS)),
                        fingerprint: Some(captured.fingerprint.clone()),
                        ..Default::default()
                    });
                    next_record(checkpoint, input.output);
                    return Ok(false);
                }
                Progress::Document(bytes) => bytes,
            };
            let written = match input.output {
                Output::Individual => {
                    let name = document_name(template, captured.position);
                    let done = append(
                        &name,
                        "application/pdf",
                        key,
                        &bytes,
                        &mut checkpoint.offset,
                    )?;
                    if done {
                        let artifact_id = artifacts::finalize_output(&name)?;
                        let mut result = rendered_result(&captured, &name, outcome.missing);
                        result.artifact_id = Some(artifact_id.clone());
                        if let Some(attribute) = &template.attach_to {
                            match attach(
                                &captured.record_id,
                                attribute,
                                checkpoint.context_id.as_deref(),
                                &artifact_id,
                                &file_name(&outcome.title),
                            ) {
                                Ok(file_id) => result.attached_file = Some(file_id),
                                Err(error) => {
                                    let message = format!("Not saved to `{attribute}`: {error}");
                                    result.attachment_error =
                                        Some(truncate(&message, MAX_REASON_CHARS));
                                }
                            }
                        }
                        checkpoint.results.push(result);
                        let index = checkpoint.results.len() - 1;
                        annotate(
                            request,
                            input,
                            &mut checkpoint.results,
                            &[index],
                            &artifact_id,
                        );
                    }
                    done
                }
                _ => {
                    let name = document_name(template, captured.position);
                    // The entry is computed from the archive as it was
                    // before this record, however many batches write it.
                    let mut zip = checkpoint.zip.clone();
                    let entry = zip.entry(&name, &bytes)?;
                    let done = append(
                        &zip_name(template),
                        "application/zip",
                        key,
                        &entry,
                        &mut checkpoint.offset,
                    )?;
                    if done {
                        checkpoint.zip = zip;
                        checkpoint
                            .results
                            .push(rendered_result(&captured, &name, outcome.missing));
                    }
                    done
                }
            };
            if written {
                next_record(checkpoint, input.output);
            }
            Ok(false)
        }
        Phase::Finalize => {
            if input.output == Output::Zip {
                let name = zip_name(template);
                let piece = checkpoint.zip.clone().finish();
                if append(
                    &name,
                    "application/zip",
                    &request.batch_key,
                    &piece,
                    &mut checkpoint.offset,
                )? {
                    let artifact_id = artifacts::finalize_output(&name)?;
                    finished_output(checkpoint, &name, artifact_id);
                }
                return Ok(false);
            }
            // The combined job: close it, send it, and collect the PDF.
            let service = Service::configured(&request.configuration)?;
            let mut job = checkpoint.job.clone().unwrap_or_default();
            let progress = advance(
                request,
                &service,
                &mut job,
                &job_name(template, None),
                &job_key(request, None),
                || render::job_end(&template.name).into_bytes(),
                &mut checkpoint.offset,
                &mut checkpoint.wait,
            )?;
            checkpoint.job = Some(job);
            match progress {
                Progress::Going => {}
                Progress::Failed(reason) => {
                    let reason = truncate(&reason, MAX_REASON_CHARS);
                    for result in checkpoint
                        .results
                        .iter_mut()
                        .filter(|item| item.status == "rendered")
                    {
                        result.status = "failed".into();
                        result.reason = Some(reason.clone());
                        result.output_name = None;
                    }
                    checkpoint.job = None;
                    checkpoint.offset = 0;
                    checkpoint.phase = Phase::Report;
                }
                Progress::Document(bytes) => {
                    let name = combined_name(template);
                    if append(
                        &name,
                        "application/pdf",
                        &request.batch_key,
                        &bytes,
                        &mut checkpoint.offset,
                    )? {
                        let artifact_id = artifacts::finalize_output(&name)?;
                        checkpoint.job = None;
                        finished_output(checkpoint, &name, artifact_id);
                    }
                }
            }
            Ok(false)
        }
        Phase::Annotate => {
            // Only records included in the finalized output.
            let indexes: Vec<usize> = checkpoint
                .results
                .iter()
                .enumerate()
                .filter(|(_, item)| item.status == "rendered")
                .map(|(index, _)| index)
                .collect();
            let artifact_id = checkpoint.combined_artifact.clone().unwrap_or_default();
            annotate(
                request,
                input,
                &mut checkpoint.results,
                &indexes,
                &artifact_id,
            );
            checkpoint.phase = Phase::Report;
            Ok(false)
        }
        Phase::Report => {
            let report = serde_json::to_vec_pretty(&json!({
                "operation": request.operation_id,
                "run_id": request.run_id,
                "template": input.template,
                "output": input.output,
                "results": checkpoint.results,
            }))
            .map_err(|_| "report could not be serialized")?;
            let done = append(
                REPORT_OUTPUT,
                "application/json",
                &request.batch_key,
                &report,
                &mut checkpoint.offset,
            )?;
            if done {
                artifacts::finalize_output(REPORT_OUTPUT)?;
            }
            Ok(done)
        }
    }
}

/// Refuses a run whose template is missing or invalid, or that has no
/// render service to send its documents to, before it starts; and pins the
/// template it will render.
pub fn prepare(request: &OperationRequest) -> Result<String, String> {
    let input: Input =
        serde_json::from_str(&request.input).map_err(|_| "The request is not valid.")?;
    Service::configured(&request.configuration)?;
    pin_template(request, &input)?;
    Ok("validated document request".into())
}

/// Forgets the run's pinned template once the run has ended. A copy that
/// cannot be removed now is harmless: it is never read again.
pub fn release(request: &OperationRequest) {
    let _ = api::call(
        "storage.delete.v1",
        &json!({ "key": run_key(request) }).to_string(),
    );
}

/// An unreadable input, checkpoint or template cannot succeed on retry, so
/// it is rejected (the run dead-letters); host call failures are retried.
pub fn process_batch(request: &OperationRequest) -> Result<BatchOutcome, Failure> {
    let input: Input = serde_json::from_str(&request.input)
        .map_err(|_| rejected("invalid_input", "The request is not valid."))?;
    let mut checkpoint: Checkpoint = serde_json::from_str(&request.checkpoint)
        .map_err(|_| rejected("invalid_checkpoint", "The run's checkpoint is not valid."))?;
    let template =
        load_template(request, &input).map_err(|message| rejected("invalid_template", message))?;
    let done = step(request, &input, &template, &mut checkpoint)?;
    let resume_after_ms = checkpoint.wait.take();
    Ok(BatchOutcome {
        progress: progress(&checkpoint),
        checkpoint: serde_json::to_string(&checkpoint)
            .map_err(|_| rejected("invalid_checkpoint", "The checkpoint cannot be saved."))?,
        done,
        resume_after_ms,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn template(body: &str) -> Template {
        Template {
            id: "sheet".into(),
            name: "Sheet".into(),
            title: "{{ title }}".into(),
            body: body.into(),
            content: None,
            page_size: Default::default(),
            attach_to: None,
        }
    }

    fn member() -> Value {
        json!({
            "record_id": "rec-1",
            "position": 4,
            "status": "available",
            "updated_at": "2026-12-01T10:00:00Z",
            "values": {
                "title": {"value": "  Łożysko  ", "source_context": "default"},
                "price": {"value": 12345.5},
                "in_stock": {"value": true},
                "tags": {"value": ["a", "", "b"]},
                "blank": {"value": "  "},
                "specification": {"value": {"nested": 1}},
            }
        })
    }

    #[test]
    fn captures_the_named_values_as_the_viewer_reads_them() {
        let captured = capture(
            &member(),
            "now",
            &template("{{ price }} {{ in_stock }}"),
            "pl-PL",
        );
        assert_eq!(captured.record_id, "rec-1");
        assert_eq!(captured.position, 4);
        assert_eq!(captured.value("title"), Some("Łożysko"));
        assert_eq!(captured.value("price"), Some("12\u{a0}345,5"));
        assert_eq!(captured.value("in_stock"), Some("tak"));
        assert_eq!(captured.value("tags"), None);
        assert!(captured.all.is_empty());
        assert_eq!(captured.fingerprint.len(), 32);
    }

    #[test]
    fn numbers_follow_the_number_format_and_words_the_language() {
        let input: Input = serde_json::from_value(json!({
            "template": "t", "output": "individual", "locale": "pl", "format_locale": "en-US",
        }))
        .unwrap();
        let captured = capture(
            &member(),
            "now",
            &template("{{ price }} {{ in_stock }}"),
            input.locales(),
        );
        assert_eq!(captured.value("price"), Some("12,345.5"));
        assert_eq!(captured.value("in_stock"), Some("tak"));
        let plain: Input =
            serde_json::from_value(json!({"template": "t", "output": "zip", "locale": "pl"}))
                .unwrap();
        assert_eq!(plain.locales().numbers, "pl");
    }

    #[test]
    fn captures_every_value_only_when_the_template_prints_them() {
        let captured = capture(&member(), "now", &template("{{ record.values }}"), "en-US");
        let codes: Vec<&str> = captured.all.iter().map(|(code, _)| code.as_str()).collect();
        assert_eq!(codes, ["in_stock", "price", "tags", "title"]);
        assert_eq!(captured.all[1].1, "12,345.5");
        assert_eq!(captured.all[2].1, "a, b");
    }

    #[test]
    fn a_capture_stays_within_its_budget() {
        let mut member = member();
        for index in 0..40 {
            member["values"][format!("long_{index:02}")] = json!({"value": "x".repeat(5_000)});
        }
        let captured = capture(&member, "now", &template("{{ record.values }}"), "");
        let bytes: usize = captured
            .all
            .iter()
            .map(|(code, value)| code.len() + value.len())
            .sum();
        assert!(bytes <= MAX_CAPTURE_BYTES, "{bytes}");
        assert!(
            captured
                .all
                .iter()
                .all(|(_, value)| value.len() <= MAX_VALUE_CHARS)
        );
        // The checkpoint keeps the capture while the record is rendered.
        let checkpoint = Checkpoint {
            pending: Some(captured),
            ..Default::default()
        };
        assert!(serde_json::to_string(&checkpoint).unwrap().len() < 32 * 1024);
    }

    #[test]
    fn the_fingerprint_follows_the_captured_content() {
        let template = template("{{ price }}");
        let first = capture(&member(), "now", &template, "");
        assert_eq!(
            first.fingerprint,
            capture(&member(), "later", &template, "").fingerprint
        );
        let mut changed = member();
        changed["values"]["price"]["value"] = json!(1);
        assert_ne!(
            first.fingerprint,
            capture(&changed, "now", &template, "").fingerprint
        );
    }

    #[test]
    fn a_record_with_none_of_the_values_fails() {
        let template = template("{{ weight }}");
        let mut empty = member();
        empty["values"] = json!({});
        assert!(validate(&template, &capture(&empty, "now", &template, "")).is_err());
        assert!(validate(&template, &capture(&member(), "now", &template, "")).is_ok());
    }

    #[test]
    fn a_result_lists_only_the_first_missing_codes() {
        let captured = capture(&member(), "now", &template("x"), "");
        let missing: Vec<String> = (0..30)
            .map(|index| format!("attribute_code_{index:02}"))
            .collect();
        let result = rendered_result(&captured, "sheet-5.pdf", missing);
        assert_eq!(result.missing_count, 30);
        assert_eq!(result.missing_values.len(), 7);
        let result = rendered_result(&captured, "sheet-5.pdf", vec!["sku".into()]);
        assert_eq!((result.missing_count, result.missing_values.len()), (1, 1));
    }

    #[test]
    fn a_document_is_named_after_its_title() {
        assert_eq!(file_name("Łożysko 6204"), "Łożysko 6204.pdf");
        assert_eq!(file_name("  FV 1/11/2026\n "), "FV 1/11/2026.pdf");
        assert_eq!(file_name(" .. "), "document.pdf");
        assert_eq!(file_name(&"x".repeat(200)).chars().count(), 84);
    }

    #[test]
    fn a_piece_is_appended_in_slices() {
        assert_eq!(next_slice(10, 0), (0..10, true));
        assert_eq!(next_slice(0, 0), (0..0, true));
        assert_eq!(next_slice(100_000, 0), (0..65_536, false));
        assert_eq!(next_slice(100_000, 65_536), (65_536..100_000, true));
        assert_eq!(next_slice(65_536, 0), (0..65_536, true));
    }

    #[test]
    fn progress_counts_outcomes_and_lists_failures() {
        let result = |status: &str, annotation: Option<&str>| RecordResult {
            record_id: "rec".into(),
            status: status.into(),
            reason: (status == "failed").then(|| "no values".to_owned()),
            annotation: annotation.map(str::to_owned),
            ..Default::default()
        };
        let checkpoint = Checkpoint {
            total: 5,
            results: vec![
                result("rendered", Some("applied")),
                result("rendered", Some("annotation_failed")),
                result("failed", None),
                result("skipped", None),
                RecordResult {
                    attachment_error: Some("not saved".into()),
                    ..result("rendered", Some("applied"))
                },
            ],
            ..Default::default()
        };
        let progress: Value = serde_json::from_str(&progress(&checkpoint)).unwrap();
        assert_eq!(progress["completed"], 5);
        assert_eq!(progress["total"], 5);
        assert_eq!(
            progress["outcome"],
            json!({"succeeded": 1, "failed": 3, "skipped": 1})
        );
        assert_eq!(
            progress["results"],
            json!([
                {"record_id": "rec", "outcome": "failed", "message": null},
                {"record_id": "rec", "outcome": "failed", "message": "no values"},
                {"record_id": "rec", "outcome": "failed", "message": "not saved"},
            ])
        );
    }

    #[test]
    fn checkpoints_round_trip_with_and_without_skipped_fields() {
        for missing in [Vec::new(), vec!["colour".to_owned()]] {
            let checkpoint = Checkpoint {
                phase: Phase::Report,
                offset: 7,
                results: vec![RecordResult {
                    record_id: "rec-1".into(),
                    status: "rendered".into(),
                    artifact_id: Some("artifact".into()),
                    missing_values: missing.clone(),
                    ..Default::default()
                }],
                ..Default::default()
            };
            let encoded = serde_json::to_string(&checkpoint).unwrap();
            let decoded: Checkpoint = serde_json::from_str(&encoded).unwrap();
            assert_eq!(decoded.results[0].missing_values, missing);
            assert_eq!(decoded.results[0].artifact_id.as_deref(), Some("artifact"));
            assert_eq!(decoded.offset, 7);
            assert!(decoded.phase == Phase::Report);
        }
        let fresh: Checkpoint = serde_json::from_str("{}").unwrap();
        assert!(fresh.phase == Phase::Capture && fresh.results.is_empty());
    }

    #[test]
    fn a_full_selection_fits_in_the_checkpoint() {
        let results: Vec<RecordResult> = (0..50)
            .map(|position| RecordResult {
                record_id: "0193c2f4-7a1e-7b3a-9c55-2f6f0c1d8e21".into(),
                position,
                status: "rendered".into(),
                reason: Some("r".repeat(MAX_REASON_CHARS)),
                missing_values: vec!["a_rather_long_attribute_code".into(); 4],
                missing_count: 40,
                output_name: Some("template-with-a-long-id-50.pdf".into()),
                artifact_id: Some("0193c2f4-7a1e-7b3a-9c55-2f6f0c1d8e21".into()),
                fingerprint: Some("f".repeat(32)),
                read_at: Some("2026-12-12T12:00:00.000000Z".into()),
                annotation: Some("annotation_failed".into()),
                annotation_error: Some("e".repeat(MAX_REASON_CHARS)),
                attached_file: None,
                attachment_error: Some("a".repeat(MAX_REASON_CHARS)),
            })
            .collect();
        let checkpoint = Checkpoint {
            results,
            ..Default::default()
        };
        let size = serde_json::to_string(&checkpoint).unwrap().len();
        // Leaves room for a pending capture as JSON, and for the archive's
        // entries or the combined PDF's state.
        let rest = MAX_CAPTURE_BYTES * 5 / 4 + 10 * 1024;
        assert!(size + rest < 64 * 1024, "{size}");
    }
}
