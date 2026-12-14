//! The render service a run sends its documents to, through the host's
//! broker (attricat-render's protocol v1).
//!
//! A job is a run output (the JSON [`attricat_documents_core::render`]
//! writes) that `transfer.exchange-v1` POSTs to `/v1/render`. The service
//! answers with the document itself, which the host keeps as an input
//! artifact of the run: the component publishes it as an output or attaches
//! it to a record without its bytes passing through. The service's origin is
//! the installation's `render_url` setting, which the host-permission rule
//! takes its host from; its token is the `render_token` secret, which the
//! host adds to each request without the component seeing it.

use serde_json::{Value, json};

use crate::attricat::host::{artifacts, transfer};

/// The host-permission rule every request to the service goes through.
const RULE: &str = "render";
const TOKEN_SECRET: &str = "render_token";
/// The largest document a run reads into the component, to put it in a ZIP.
pub const MAX_DOCUMENT_BYTES: u64 = 16 * 1024 * 1024;
/// The largest error answer a run reads.
const MAX_ERROR_BYTES: u64 = 64 * 1024;
/// How long a run waits before sending a job again, in milliseconds.
const RETRY_MS: u64 = 5_000;

/// Where the service is, from the installation's configuration.
pub struct Service {
    base: String,
}

impl Service {
    /// The service the installation's configuration names, or why there is
    /// none.
    pub fn configured(configuration: &str) -> Result<Self, String> {
        let configuration: Value = serde_json::from_str(configuration).unwrap_or(Value::Null);
        let url = configuration["render_url"]
            .as_str()
            .unwrap_or_default()
            .trim();
        if !url.starts_with("https://") {
            return Err(
                "No render service is configured. An administrator sets its address (render_url) in the extension's configuration."
                    .into(),
            );
        }
        Ok(Self {
            base: url.trim_end_matches('/').to_owned(),
        })
    }

    /// Sends a finalized job to the service and keeps its answer. `key` is
    /// the exchange's key: the host records each exchange under it and
    /// returns the recorded answer when it is asked again, so a replayed
    /// batch sends nothing twice. A job whose outcome is unknown is sent
    /// again under a new key, which is safe because rendering changes
    /// nothing at the service.
    pub fn render(&self, key: &str, job_artifact: &str) -> Result<Rendered, String> {
        let response = transfer::exchange_v1(
            &json!({
                "host_permission_id": RULE,
                "url": format!("{}/v1/render", self.base),
                "method": "POST",
                "artifact_id": job_artifact,
                "exchange_key": key,
                "headers": {"content-type": "application/json"},
                "secret_headers": [secret_header()],
            })
            .to_string(),
        )?;
        let response = parse(&response)?;
        let status = response["status"].as_u64();
        Ok(match response["outcome"].as_str() {
            Some("response") => match (status, response["artifact_id"].as_str()) {
                (Some(200), Some(document)) => Rendered::Document {
                    artifact: document.to_owned(),
                    bytes: response["length"].as_u64().unwrap_or_default(),
                },
                (Some(200), None) => {
                    Rendered::Failed("The render service sent an empty document.".into())
                }
                (Some(401 | 403), _) => Rendered::Failed(
                    "The render service refused the extension's token (render_token).".into(),
                ),
                (Some(429 | 500..), _) => Rendered::Retry {
                    after_ms: RETRY_MS,
                    new_key: true,
                },
                (_, answer) => Rendered::Failed(refusal(answer)),
            },
            Some("rate_limited") => Rendered::Retry {
                after_ms: response["retry_after_ms"].as_u64().unwrap_or(RETRY_MS),
                new_key: false,
            },
            Some("uncertain") if response["reason"] == "response_too_large" => {
                Rendered::Failed("The document is larger than the render rule allows.".into())
            }
            // Nothing was sent, so the key may be used again.
            Some("unreachable") => Rendered::Retry {
                after_ms: RETRY_MS,
                new_key: false,
            },
            // The host never resends an exchange: ask again under a new key.
            _ => Rendered::Retry {
                after_ms: RETRY_MS,
                new_key: true,
            },
        })
    }
}

/// What sending a job came to.
pub enum Rendered {
    /// The document, as an input artifact of the run, and its size.
    Document { artifact: String, bytes: u64 },
    /// Send it again after this many milliseconds, under a new key if the
    /// last one is spent.
    Retry { after_ms: u64, new_key: bool },
    /// The service could not set it; the reason is for the person.
    Failed(String),
}

fn secret_header() -> Value {
    json!({"secret": TOKEN_SECRET, "header": "authorization", "prefix": "Bearer "})
}

fn parse(value: &str) -> Result<Value, String> {
    serde_json::from_str(value).map_err(|_| "The host's answer could not be read.".to_owned())
}

/// Why the service refused a job, from the error it answered with.
fn refusal(answer: Option<&str>) -> String {
    let error = answer
        .and_then(|artifact| read_input(artifact, MAX_ERROR_BYTES).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or(Value::Null);
    failure(&error)
}

/// A failed job's reason, with the line Typst named.
fn failure(error: &Value) -> String {
    let message = error["message"]
        .as_str()
        .unwrap_or("The document could not be set.");
    match (error["code"].as_str(), error["line"].as_u64()) {
        (Some("source_error"), Some(line)) => {
            format!("The document could not be set (line {line}): {message}")
        }
        (Some("limit_exceeded"), _) => format!("The document is too large to set: {message}"),
        _ => format!("The render service could not set the document: {message}"),
    }
}

/// Reads a whole input artifact of at most `limit` bytes.
pub fn read_input(artifact_id: &str, limit: u64) -> Result<Vec<u8>, String> {
    let handle = artifacts::open_input(artifact_id)?;
    let mut bytes = Vec::new();
    loop {
        let chunk = artifacts::read(&handle, 65_536)?;
        if chunk.is_empty() {
            return Ok(bytes);
        }
        bytes.extend(chunk);
        if bytes.len() as u64 > limit {
            return Err(format!(
                "The rendered document is larger than {} MiB.",
                limit / (1024 * 1024)
            ));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_service_comes_from_the_configuration() {
        let service = Service::configured(r#"{"render_url": "https://render.example.com/"}"#)
            .ok()
            .unwrap();
        assert_eq!(service.base, "https://render.example.com");
        assert!(Service::configured("{}").is_err());
        assert!(Service::configured(r#"{"render_url": "http://insecure.test"}"#).is_err());
    }

    #[test]
    fn failures_name_the_line() {
        let error = json!({"code": "source_error", "message": "unclosed delimiter", "line": 12});
        assert_eq!(
            failure(&error),
            "The document could not be set (line 12): unclosed delimiter"
        );
        assert_eq!(
            failure(&Value::Null),
            "The render service could not set the document: The document could not be set."
        );
    }
}
