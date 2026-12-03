//! The TypeScript contracts and the generated Rust types must agree byte for byte on the wire.
//! The codegen writes representative messages to the fixture; every one must deserialize into the
//! generated type and serialize back to the same JSON.

use frisket_lib::contracts::{RequestEnvelope, SidecarOutbound};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;

fn fixture() -> Value {
    let text = include_str!("fixtures/wire-samples.json");
    serde_json::from_str(text).expect("fixture is valid JSON")
}

fn round_trip<T: DeserializeOwned + Serialize>(sample: &Value) {
    let typed: T = serde_json::from_value(sample.clone())
        .unwrap_or_else(|error| panic!("{error} while decoding {sample}"));
    let back = serde_json::to_value(&typed).expect("serializes");
    assert_eq!(&back, sample);
}

#[test]
fn requests_round_trip_through_the_generated_types() {
    let fixture = fixture();
    let requests = fixture["requests"].as_array().expect("requests array");
    assert!(!requests.is_empty());
    for sample in requests {
        round_trip::<RequestEnvelope>(sample);
    }
}

#[test]
fn outbound_messages_round_trip_through_the_generated_types() {
    let fixture = fixture();
    let outbound = fixture["outbound"].as_array().expect("outbound array");
    assert!(!outbound.is_empty());
    for sample in outbound {
        round_trip::<SidecarOutbound>(sample);
    }
}

#[test]
fn rejects_an_unknown_method() {
    let line = r#"{"v":1,"kind":"request","id":"x","method":"providers.explode","params":{}}"#;
    assert!(serde_json::from_str::<RequestEnvelope>(line).is_err());
}
