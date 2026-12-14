//! The host-independent part of Attricat Documents: templates and their
//! blocks ([`template`]), how values are written for a reader ([`format`]),
//! a record's document as Typst markup and the render jobs that carry it to
//! a render service ([`render`]), and the ZIP archive that holds several
//! documents ([`zip`]).

pub mod format;
pub mod render;
pub mod template;
pub mod zip;
