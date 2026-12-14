//! Attricat Documents: PDF documents generated from records and templates.
//!
//! One component on the `attricat:host@1.7.0` ABI (`command-extension`
//! world). Its work is the `generate-documents` operation ([`operation`]),
//! started for a record or an Explorer selection from the extension's
//! dialog. Templates are saved in the extension's storage by its Templates
//! application. Templates, their marks and the PDF layout are the
//! host-independent `attricat-documents-core` crate.
//!
//! The world also exports an event handler, commands and a webhook
//! receiver; the manifest declares none of them, so the host never calls
//! them.

wit_bindgen::generate!({
    path: "wit",
    world: "command-extension",
});

mod operation;
mod service;

use attricat::host::api::Event;
use attricat::host::outcomes::{Failure, Retry};
use exports::attricat::host::{
    commands::{CommandFailure, CommandRejection, CommandRequest, CommandResponse},
    deferrable_operations::{BatchOutcome, OperationRequest},
    event_handler::Delivery,
    webhook_receiver::{WebhookOutcome, WebhookRequest},
};

/// Host call failures are temporary: the host retries the batch with
/// backoff instead of quarantining the installation.
impl From<String> for Failure {
    fn from(message: String) -> Self {
        Failure::Retry(Retry {
            message,
            after_ms: None,
        })
    }
}

struct Extension;

impl exports::attricat::host::deferrable_operations::Guest for Extension {
    fn prepare(request: OperationRequest) -> Result<String, String> {
        operation::prepare(&request)
    }

    fn start(_request: OperationRequest) -> Result<String, String> {
        Ok("started".into())
    }

    fn process_batch(request: OperationRequest) -> Result<BatchOutcome, Failure> {
        operation::process_batch(&request)
    }

    fn checkpoint(_request: OperationRequest) -> Result<(), String> {
        Ok(())
    }

    fn finish(request: OperationRequest) -> Result<(), String> {
        operation::release(&request);
        Ok(())
    }

    fn cancel(request: OperationRequest) -> Result<(), String> {
        operation::release(&request);
        Ok(())
    }
}

impl exports::attricat::host::event_handler::Guest for Extension {
    fn handle_event(_event: Event, _delivery: Delivery) -> Result<(), Failure> {
        Ok(())
    }
}

impl exports::attricat::host::commands::Guest for Extension {
    fn handle_command(_request: CommandRequest) -> Result<CommandResponse, CommandFailure> {
        Err(CommandFailure::Rejected(CommandRejection {
            code: "unknown_command".into(),
            message: "Attricat Documents has no commands.".into(),
        }))
    }
}

impl exports::attricat::host::webhook_receiver::Guest for Extension {
    fn receive(_request: WebhookRequest) -> Result<WebhookOutcome, String> {
        Err("attricat-documents receives no webhooks".into())
    }
}

export!(Extension);
