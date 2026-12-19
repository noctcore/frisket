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
    for pick in [
        "allow-pick-project-location",
        "allow-pick-projects-folder",
        "allow-pick-claude-cli",
    ] {
        assert!(permissions.contains(&pick), "{pick}");
    }
}

/// The webview opens dialogs only through the pick commands, which turn a pick into a grant. A
/// dialog permission would let it read picked paths without a grant, or open save dialogs.
#[test]
fn the_webview_gets_no_dialog_or_fs_permission() {
    let capability = read_json("capabilities/default.json");
    let granted: Vec<String> = capability["permissions"]
        .as_array()
        .expect("permissions list")
        .iter()
        .filter_map(|entry| {
            entry
                .as_str()
                .or_else(|| entry["identifier"].as_str())
                .map(str::to_owned)
        })
        .collect();
    let plugin = granted
        .iter()
        .find(|id| id.starts_with("dialog:") || id.starts_with("fs:"));
    assert!(plugin.is_none(), "{plugin:?}");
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
    for command in [
        "pick_project_location",
        "pick_projects_folder",
        "pick_claude_cli",
    ] {
        let permission = format!("allow-{}", command.replace('_', "-"));
        assert_eq!(
            app[permission.as_str()]["commands"]["allow"],
            serde_json::json!([command])
        );
    }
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

/// The proofs frame the project's dev server, which the sidecar binds to 127.0.0.1 on a port it
/// picks. The CSP lets frames load from that loopback address only: no other host, no https or
/// file pages, and nothing for objects. The release config has no CSP of its own; it merges
/// over this one.
#[test]
fn frames_load_only_from_the_loopback_dev_server() {
    assert!(read_json("tauri.release.conf.json")["app"]["security"].is_null());
    let config = read_json("tauri.conf.json");
    let csp = config["app"]["security"]["csp"]
        .as_str()
        .expect("a CSP string");
    let directive = |name: &str| -> Vec<&str> {
        csp.split(';')
            .map(str::trim)
            .find_map(|part| part.strip_prefix(name))
            .unwrap_or_default()
            .split_whitespace()
            .collect()
    };
    assert_eq!(directive("frame-src "), ["http://127.0.0.1:*"]);
    assert_eq!(directive("object-src "), ["'none'"]);
    assert_eq!(directive("default-src "), ["'self'"]);
}
