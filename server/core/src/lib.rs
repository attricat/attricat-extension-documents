//! The host-independent part of Attricat Documents: templates and their
//! marks ([`template`]), how values are written for a reader ([`format`]),
//! setting a record's document with Typst ([`render`]), joining records'
//! PDFs into one ([`merge`]) and the ZIP archive that holds several
//! documents ([`zip`]).

pub mod format;
pub mod merge;
pub mod render;
pub mod template;
pub mod zip;
