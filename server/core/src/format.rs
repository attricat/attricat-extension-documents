//! Writing values the way the person who started a run reads them. An
//! operation batch has no viewer, so the dialog passes the viewer's format
//! locale, such as `pl-PL`, in the run's input.

/// How a locale writes numbers.
struct Numbers {
    decimal: char,
    group: Option<char>,
    /// The fewest integer digits that are grouped: Polish and Spanish write
    /// `1234` but `12 345`.
    min_grouped: usize,
}

const NO_BREAK_SPACE: char = '\u{a0}';

fn language(locale: &str) -> &str {
    locale.split(['-', '_']).next().unwrap_or_default()
}

fn numbers(locale: &str) -> Numbers {
    let numbers = |decimal, group, min_grouped| Numbers {
        decimal,
        group: Some(group),
        min_grouped,
    };
    match language(locale).to_ascii_lowercase().as_str() {
        "en" | "ja" | "zh" | "ko" | "he" | "th" => numbers('.', ',', 4),
        "pl" => numbers(',', NO_BREAK_SPACE, 5),
        "es" => numbers(',', '.', 5),
        "de" | "nl" | "it" | "pt" | "da" | "tr" | "id" | "el" | "ro" | "hr" | "sl" => {
            numbers(',', '.', 4)
        }
        "fr" | "cs" | "sk" | "ru" | "uk" | "sv" | "nb" | "no" | "fi" | "bg" | "hu" | "lt"
        | "lv" | "et" => numbers(',', NO_BREAK_SPACE, 4),
        // An unknown locale reads the number as it is stored.
        _ => Numbers {
            decimal: '.',
            group: None,
            min_grouped: usize::MAX,
        },
    }
}

/// A JSON number as the locale writes it: `1234567.5` is `1 234 567,5` in
/// `pl-PL` and `1,234,567.5` in `en-US`. The digits are never rounded.
/// Anything that is not a plain decimal number is returned as it is.
pub fn number(text: &str, locale: &str) -> String {
    let (sign, digits) = match text.strip_prefix('-') {
        Some(rest) => ("-", rest),
        None => ("", text),
    };
    let (integer, fraction) = match digits.split_once('.') {
        Some((integer, fraction)) => (integer, Some(fraction)),
        None => (digits, None),
    };
    let plain = |part: &str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
    if !plain(integer) || !fraction.is_none_or(plain) {
        return text.to_owned();
    }
    let numbers = numbers(locale);
    let mut out = String::from(sign);
    match numbers.group {
        Some(group) if integer.len() >= numbers.min_grouped => {
            for (index, digit) in integer.chars().enumerate() {
                if index > 0 && (integer.len() - index) % 3 == 0 {
                    out.push(group);
                }
                out.push(digit);
            }
        }
        _ => out.push_str(integer),
    }
    if let Some(fraction) = fraction {
        out.push(numbers.decimal);
        out.push_str(fraction);
    }
    out
}

/// Yes or no in the locale's language; English for one without a
/// translation here.
pub fn boolean(value: bool, locale: &str) -> &'static str {
    match (language(locale).to_ascii_lowercase().as_str(), value) {
        ("pl", true) => "tak",
        ("pl", false) => "nie",
        ("de", true) => "ja",
        ("de", false) => "nein",
        (_, true) => "yes",
        (_, false) => "no",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_follow_the_locale() {
        assert_eq!(number("1234567.5", "pl-PL"), "1\u{a0}234\u{a0}567,5");
        assert_eq!(number("1234.5", "pl-PL"), "1234,5");
        assert_eq!(number("1234567.5", "en-US"), "1,234,567.5");
        assert_eq!(number("1234", "en"), "1,234");
        assert_eq!(number("-1234567", "de-DE"), "-1.234.567");
        assert_eq!(number("999", "de"), "999");
        assert_eq!(number("0.125", "fr_FR"), "0,125");
        assert_eq!(number("1234567.5", ""), "1234567.5");
        assert_eq!(number("1234567.5", "xx"), "1234567.5");
    }

    #[test]
    fn what_is_not_a_plain_number_is_left_alone() {
        for text in ["1e21", "", "-", "1.", ".5", "12a", "NaN"] {
            assert_eq!(number(text, "pl-PL"), text);
        }
    }

    #[test]
    fn booleans_are_words() {
        assert_eq!(boolean(true, "pl-PL"), "tak");
        assert_eq!(boolean(false, "en-GB"), "no");
        assert_eq!(boolean(true, ""), "yes");
    }
}
