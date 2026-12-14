//! Writes the render job for a built-in template and sample values:
//! `cargo run -p attricat-documents-core --example sample -- job.json [template] [copies]`.
//! With a number of copies, they make one combined job, as a combined run
//! sends it. Send it to a render service with
//! `curl -X POST --data-binary @job.json -H "authorization: Bearer $TOKEN" <service>/v1/render -o out.pdf`.

use attricat_documents_core::render::{JOB_START, job, job_end, job_piece, markup};
use attricat_documents_core::template::{Values, builtins};

struct Record(Vec<(String, String)>);

impl Values for Record {
    fn value(&self, code: &str) -> Option<&str> {
        self.0
            .iter()
            .find(|(name, _)| name == code)
            .map(|(_, value)| value.as_str())
    }
    fn record_id(&self) -> &str {
        "0193c2f4-7a1e-7b3a-9c55-2f6f0c1d8e21"
    }
    fn fingerprint(&self) -> &str {
        "9f2c41d07ab35e68aa01"
    }
    fn all(&self) -> &[(String, String)] {
        &self.0
    }
}

fn main() {
    let path = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "sample.pdf".into());
    let id = std::env::args()
        .nth(2)
        .unwrap_or_else(|| "datasheet".into());
    let record = Record(
        [
            ("title", "Łożysko kulkowe 6204-2RS"),
            ("sku", "ŁK-6204-2RS"),
            ("price", "1\u{a0}234,50 zł"),
            ("description", "Jednorzędowe łożysko kulkowe z obustronnym uszczelnieniem gumowym. Zażółć gęślą jaźń: nadaje się do pracy w zapylonym otoczeniu, bez dosmarowywania przez cały okres eksploatacji."),
            ("inner_diameter", "20 mm"),
            ("outer_diameter", "47 mm"),
            ("in_stock", "tak"),
        ]
        .map(|(code, value)| (code.to_owned(), value.to_owned()))
        .to_vec(),
    );
    let template = builtins()
        .into_iter()
        .find(|template| template.id == id)
        .expect("a built-in template");
    let copies: usize = std::env::args().nth(3).map_or(0, |n| n.parse().unwrap());
    let (markup, outcome) = markup(&template, &record);
    let bytes = if copies == 0 {
        job(&markup, &outcome.title)
    } else {
        let mut combined = String::from(JOB_START);
        for copy in 0..copies {
            combined.push_str(&job_piece(&markup, copy == 0));
        }
        combined.push_str(&job_end(&template.name));
        combined.into_bytes()
    };
    println!("{} bytes, missing {:?}", bytes.len(), outcome.missing);
    std::fs::write(path, bytes).unwrap();
}
