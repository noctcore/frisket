//! End to end: spawn the real sidecar with Bun from the repository, as `tauri dev` does, and ask
//! it which providers are installed. The answer depends on the machine (the Claude CLI may be
//! missing), so only the shape is checked. Skipped when Bun or the installed workspace is absent.
//! Debug builds only: release builds have no source launcher.
#![cfg(debug_assertions)]

use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use frisket_lib::contracts::{MethodName, ProvidersDetectResult};
use frisket_lib::sidecar::{
    ProcessLauncher, RestartPolicy, SidecarStatus, Supervisor, SupervisorEvent,
};

fn bun_available() -> bool {
    Command::new("bun")
        .arg("--version")
        .output()
        .is_ok_and(|out| out.status.success())
}

#[tokio::test]
async fn real_sidecar_answers_providers_detect() {
    let entry = frisket_lib::sidecar::dev_entry();
    let workspace = entry
        .parent()
        .and_then(|src| src.parent())
        .map(|dir| dir.join("node_modules"));
    if !bun_available() || !workspace.is_some_and(|dir| dir.exists()) {
        eprintln!("skipped: needs bun on PATH and `pnpm install` in the repository");
        return;
    }
    let statuses = Arc::new(Mutex::new(Vec::new()));
    let sink_statuses = statuses.clone();
    let supervisor = Supervisor::new(
        ProcessLauncher::Dev {
            bun: "bun".into(),
            entry,
        },
        Arc::new(move |event| {
            if let SupervisorEvent::Status(status) = event {
                sink_statuses.lock().unwrap().push(status);
            }
        }),
        RestartPolicy {
            max_restarts: 0,
            ..RestartPolicy::default()
        },
    );
    let running = tokio::spawn(supervisor.clone().run());

    let raw = supervisor
        .request(
            MethodName::ProvidersDetect,
            serde_json::json!({}),
            Duration::from_secs(60),
        )
        .await
        .expect("the sidecar answers providers.detect");
    let result: ProvidersDetectResult = serde_json::from_value(raw).expect("matches the contract");
    let claude = result
        .providers
        .iter()
        .find(|provider| provider.provider_id == "claude")
        .expect("the claude provider is registered");
    assert_eq!(claude.display_name, "Claude");

    supervisor.shutdown(std::time::Duration::from_secs(5)).await;
    tokio::time::timeout(Duration::from_secs(10), running)
        .await
        .expect("the supervisor stops after shutdown")
        .expect("the supervisor task does not panic");
    let statuses = statuses.lock().unwrap();
    assert!(statuses
        .iter()
        .any(|status| matches!(status, SidecarStatus::Ready { .. })));
    assert_eq!(statuses.last(), Some(&SidecarStatus::Stopped));
}
