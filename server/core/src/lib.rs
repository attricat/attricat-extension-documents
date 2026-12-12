//! The host-independent part of Attricat Documents: templates and their
//! marks ([`template`]), how values are written for a reader ([`format`]),
//! laying a record out as PDF pages ([`render`]) and the ZIP archive that
//! holds several documents ([`zip`]).

pub mod format;
pub mod render;
pub mod template;
pub mod zip;

pub use attricat_pdf::StreamState;
