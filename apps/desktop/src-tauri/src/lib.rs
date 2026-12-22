//! Frisket desktop shell. It owns the window and the sidecar process and relays messages between
//! them; all agent and provider logic lives in the sidecar.

pub mod commands;
pub mod contracts;
pub mod grants;
pub mod navigation;
pub mod sidecar;

use std::sync::Arc;

use tauri::{Emitter, Manager, RunEvent};

use crate::sidecar::{ProcessLauncher, RestartPolicy, SidecarLaunch, Supervisor, SupervisorEvent};

/// Event names the UI listens on.
pub const SIDECAR_EVENT: &str = "sidecar://event";
pub const SIDECAR_STATUS: &str = "sidecar://status";

pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let app = tauri::Builder::default()
        // Links open only through `openExternal` (https, guarded). The plugin's default also opens
        // any clicked `target="_blank"` link outside that guard, so that is switched off.
        .plugin(
            tauri_plugin_opener::Builder::default()
                .open_js_links_on_click(false)
                .build(),
        )
        // The window never leaves the app: see `navigation`. Dropped files and stray links do not
        // navigate it.
        .plugin(navigation::guard())
        // Native pickers for the grant commands. The webview gets no dialog permission: it opens
        // dialogs only through `grants::pick_*`, which turn a pick into a grant.
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let sink = Arc::new(move |event: SupervisorEvent| {
                let sent = match &event {
                    SupervisorEvent::Sidecar(event) => handle.emit(SIDECAR_EVENT, event),
                    SupervisorEvent::Status(status) => handle.emit(SIDECAR_STATUS, status),
                };
                if let Err(error) = sent {
                    tracing::warn!(target: "frisket", %error, "could not forward a sidecar event");
                }
            });
            // A packaged app ships the template files as resources; the sidecar reads them there.
            let resource_dir = app
                .path()
                .resource_dir()
                .inspect_err(|error| {
                    tracing::warn!(target: "frisket", %error, "no resource folder for the templates");
                })
                .ok();
            // `pnpm tauri dev` serves the shell from the dev URL, so its origin is the studio's.
            let dev_origin = app
                .config()
                .build
                .dev_url
                .as_ref()
                .map(|url| url.origin().ascii_serialization());
            let launcher = SidecarLaunch::new(ProcessLauncher::detect(), resource_dir, dev_origin);
            tracing::info!(target: "frisket", ?launcher, "starting the sidecar");
            let supervisor = Supervisor::new(launcher, sink, RestartPolicy::default());
            app.manage(supervisor.clone());
            tauri::async_runtime::spawn(supervisor.run());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::sidecar_request,
            commands::sidecar_status,
            grants::pick_project_location,
            grants::pick_projects_folder,
            grants::pick_claude_cli
        ])
        .build(tauri::generate_context!())
        .expect("failed to build the Frisket app");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            let supervisor = handle.state::<Supervisor>().inner().clone();
            tauri::async_runtime::block_on(supervisor.shutdown(sidecar::SHUTDOWN_GRACE));
        }
    });
}
