//! The sidecar commands are app permissions (declared in build.rs), granted to the main window
//! only. These checks fail if a capability widens to other windows or the commands stop being
//! declared, which would make them callable without a grant.

use serde_json::Value;

fn read_json(relative: &str) -> Value {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(relative);
    let text = std::fs::read_to_string(&path)
        .unwrap_or_else(|error| panic!("cannot read {}: {error}", path.display()));
    serde_json::from_str(&text).expect("valid JSON")
}

#[test]
fn only_the_main_window_gets_the_sidecar_commands() {
    let capability = read_json("capabilities/default.json");
    assert_eq!(capability["windows"], serde_json::json!(["main"]));
    let permissions: Vec<&str> = capability["permissions"]
        .as_array()
        .expect("permissions list")
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(permissions.contains(&"allow-sidecar-request"));
    assert!(permissions.contains(&"allow-sidecar-status"));
}

#[test]
fn the_sidecar_commands_are_declared_app_permissions() {
    let manifests = read_json("gen/schemas/acl-manifests.json");
    let app = &manifests["__app-acl__"]["permissions"];
    assert_eq!(
        app["allow-sidecar-request"]["commands"]["allow"],
        serde_json::json!(["sidecar_request"])
    );
    assert_eq!(
        app["allow-sidecar-status"]["commands"]["allow"],
        serde_json::json!(["sidecar_status"])
    );
}

#[test]
fn the_opener_may_only_open_https_urls() {
    let capability = read_json("capabilities/default.json");
    let permissions = capability["permissions"]
        .as_array()
        .expect("permissions list");
    let opener: Vec<&Value> = permissions
        .iter()
        .filter(|entry| {
            entry.as_str().is_some_and(|id| id.starts_with("opener:"))
                || entry["identifier"]
                    .as_str()
                    .is_some_and(|id| id.starts_with("opener:"))
        })
        .collect();
    assert_eq!(opener.len(), 1, "exactly one opener permission: {opener:?}");
    let grant = opener[0];
    assert_eq!(grant["identifier"], "opener:allow-open-url");
    assert_eq!(grant["allow"], serde_json::json!([{ "url": "https://*" }]));
    assert!(grant.get("deny").is_none());
}
