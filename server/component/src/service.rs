//! The render service a run sends its documents to, through the host's
//! broker (attricat-render's protocol v1).
//!
//! A job is a run output (the JSON [`attricat_documents_core::render`]
//! writes) that `transfer.deliver-output-v2` PUTs to `/v1/renders/{key}`.
//! The run then asks `/v1/renders/{key}` for its status with
//! `network.request.v2`, and fetches `/v1/renders/{key}/output` into an
//! input artifact with `transfer.fetch-input-v2`. The service's address is
//! the installation's `render_url` setting; its token is the
//! `render_token` secret, which the host adds to each request without the
//! component seeing it.

use serde_json::{Value, json};

use crate::attricat::host::{api, artifacts, transfer};

/// The host-permission rule every request to the service goes through.
const RULE: &str = "render";
const TOKEN_SECRET: &str = "render_token";
/// The largest document a run fetches: one range of `fetch-input`.
pub const MAX_DOCUMENT_BYTES: u64 = 16 * 1024 * 1024;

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

    fn url(&self, key: &str, rest: &str) -> String {
        format!("{}/v1/renders/{key}{rest}", self.base)
    }

    /// Sends a finalized job to the service under `key`. `attempt` makes a
    /// resend's delivery key new: a PUT of the same job is a no-op there.
    pub fn submit(&self, key: &str, job_artifact: &str, attempt: u32) -> Result<Sent, String> {
        let response = transfer::deliver_output_v2(
            &json!({
                "host_permission_id": RULE,
                "url": self.url(key, ""),
                "method": "PUT",
                "artifact_id": job_artifact,
                "delivery_key": format!("{key}-{attempt}"),
                "headers": {"content-type": "application/json"},
                "secret_headers": [secret_header()],
            })
            .to_string(),
        )?;
        let response = parse(&response)?;
        Ok(match response["outcome"].as_str() {
            Some("succeeded") => Sent::Accepted,
            Some("failed") if response["status"] == 409 => Sent::Refused(
                "The render service already has a different document under this run's key.".into(),
            ),
            Some("failed") if matches!(response["status"].as_u64(), Some(401 | 403)) => {
                Sent::Refused(
                    "The render service refused the extension's token (render_token).".into(),
                )
            }
            Some("rate_limited") => {
                Sent::Later(response["retry_after_ms"].as_u64().unwrap_or(5_000))
            }
            // Unreachable, uncertain, a 5xx: send again later. The service
            // keeps one job per key, so a second PUT cannot render twice.
            _ => Sent::Later(5_000),
        })
    }

    /// Where the job under `key` stands.
    pub fn status(&self, key: &str) -> Result<Status, String> {
        let response = api::call(
            "network.request.v2",
            &json!({
                "host_permission_id": RULE,
                "method": "GET",
                "url": self.url(key, ""),
                "secret_headers": [secret_header()],
            })
            .to_string(),
        )?;
        let response = parse(&response)?;
        if response["outcome"] == "rate_limited" {
            return Ok(Status::Pending(
                response["retry_after_ms"].as_u64().unwrap_or(5_000),
            ));
        }
        if response["outcome"] != "response" {
            return Ok(Status::Pending(5_000));
        }
        let status = response["status"].as_u64().unwrap_or_default();
        if status == 404 {
            return Ok(Status::Missing);
        }
        if status != 200 {
            return Ok(Status::Pending(5_000));
        }
        let body = decode_body(&response)?;
        Ok(match body["status"].as_str() {
            Some("done") => Status::Done {
                bytes: body["bytes"].as_u64().unwrap_or_default(),
                sha256: body["sha256"].as_str().unwrap_or_default().to_owned(),
            },
            Some("failed") => Status::Failed(failure(&body["error"])),
            _ => Status::Pending(1_000),
        })
    }

    /// Fetches the finished document under `key` into an input artifact
    /// and returns its ID. Replaying it returns the same artifact.
    pub fn fetch(&self, key: &str, bytes: u64, sha256: &str) -> Result<Option<String>, String> {
        let response = transfer::fetch_input_v2(
            &json!({
                "host_permission_id": RULE,
                "url": self.url(key, "/output"),
                "transfer_key": key,
                "offset": 0,
                "max_bytes": bytes,
                "etag": format!("\"{sha256}\""),
                "secret_headers": [secret_header()],
            })
            .to_string(),
        )?;
        let response = parse(&response)?;
        Ok(response["artifact_id"].as_str().map(str::to_owned))
    }
}

/// What sending a job came to.
pub enum Sent {
    Accepted,
    /// Send it again after this many milliseconds.
    Later(u64),
    /// The service will not take it; the reason is the records' failure.
    Refused(String),
}

pub enum Status {
    /// Not finished: ask again after this many milliseconds.
    Pending(u64),
    Done {
        bytes: u64,
        sha256: String,
    },
    /// The service could not set it; the reason is for the person.
    Failed(String),
    /// The service does not know the key: send the job again.
    Missing,
}

fn secret_header() -> Value {
    json!({"secret": TOKEN_SECRET, "header": "authorization", "prefix": "Bearer "})
}

fn parse(value: &str) -> Result<Value, String> {
    serde_json::from_str(value).map_err(|_| "The host's answer could not be read.".to_owned())
}

/// A brokered response's body, as JSON.
fn decode_body(response: &Value) -> Result<Value, String> {
    let encoded = response["body_base64"].as_str().unwrap_or_default();
    let bytes = base64_decode(encoded).ok_or("The render service's answer could not be read.")?;
    serde_json::from_slice(&bytes)
        .map_err(|_| "The render service's answer could not be read.".into())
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

/// Reads a whole input artifact.
pub fn read_input(artifact_id: &str) -> Result<Vec<u8>, String> {
    let handle = artifacts::open_input(artifact_id)?;
    let mut bytes = Vec::new();
    loop {
        let chunk = artifacts::read(&handle, 65_536)?;
        if chunk.is_empty() {
            return Ok(bytes);
        }
        bytes.extend(chunk);
        if bytes.len() as u64 > MAX_DOCUMENT_BYTES {
            return Err("The rendered document is larger than 16 MiB.".into());
        }
    }
}

fn base64_decode(text: &str) -> Option<Vec<u8>> {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let mut buffer = 0u32;
    let mut bits = 0;
    for byte in text
        .bytes()
        .filter(|b| !b.is_ascii_whitespace() && *b != b'=')
    {
        let value = ALPHABET.iter().position(|&c| c == byte)? as u32;
        buffer = (buffer << 6) | value;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_service_comes_from_the_configuration() {
        let service = Service::configured(r#"{"render_url": "https://render.mock.test/"}"#)
            .ok()
            .unwrap();
        assert_eq!(
            service.url("k-1", "/output"),
            "https://render.mock.test/v1/renders/k-1/output"
        );
        assert!(Service::configured("{}").is_err());
        assert!(Service::configured(r#"{"render_url": "http://insecure.test"}"#).is_err());
    }

    #[test]
    fn base64_bodies_decode() {
        assert_eq!(
            base64_decode("eyJzdGF0dXMiOiJkb25lIn0=").unwrap(),
            br#"{"status":"done"}"#
        );
        assert!(base64_decode("not base64!").is_none());
    }

    #[test]
    fn failures_name_the_line() {
        let error = json!({"code": "source_error", "message": "unclosed delimiter", "line": 12});
        assert_eq!(
            failure(&error),
            "The document could not be set (line 12): unclosed delimiter"
        );
    }
}
