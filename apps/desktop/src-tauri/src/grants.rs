//! Native pickers that grant a path. The webview cannot name a folder or an executable for the
//! sidecar to use: it asks the shell to open a native dialog, the shell sends the picked path to
//! the sidecar's shell-only `grants.issue`, and the webview gets back a grant id (and the path, to
//! show). Methods that take a picked path accept only that id. `sidecar_request` refuses the
//! shell-only methods, so a grant always follows a person's pick.

use std::time::Duration;

use serde::Serialize;
use tauri::{State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder, FilePath};
use tokio::sync::oneshot;

use crate::commands::CommandError;
use crate::contracts::{GrantKind, GrantsIssueParams, GrantsIssueResult, MethodName};
use crate::sidecar::{Supervisor, REQUEST_TIMEOUT};

/// Methods the webview may never send: only the shell calls them, after a native dialog.
pub fn is_shell_only(method: MethodName) -> bool {
    matches!(method, MethodName::GrantsIssue)
}

/// The error `sidecar_request` returns for a shell-only method; the sidecar never sees it.
pub fn shell_only_error(method: MethodName) -> CommandError {
    let name = serde_json::to_value(method)
        .ok()
        .and_then(|value| value.as_str().map(str::to_owned))
        .unwrap_or_default();
    CommandError {
        code: "shell-only".into(),
        message: format!("{name} can only be called by the desktop shell"),
        provider_code: None,
        settings_code: None,
        project_code: None,
    }
}

/// What a pick hands the webview: the grant to pass on, and the path to show.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedGrant {
    pub grant_id: String,
    pub path: String,
    pub expires_at: String,
}

fn local_error(code: &str, message: impl Into<String>) -> CommandError {
    CommandError {
        code: code.into(),
        message: message.into(),
        provider_code: None,
        settings_code: None,
        project_code: None,
    }
}

/// Run a dialog and wait for its answer without blocking the async runtime.
async fn pick(
    dialog: FileDialogBuilder<tauri::Wry>,
    folder: bool,
) -> Result<Option<FilePath>, CommandError> {
    let (sender, receiver) = oneshot::channel();
    let answer = move |path: Option<FilePath>| {
        let _ = sender.send(path);
    };
    if folder {
        dialog.pick_folder(answer);
    } else {
        dialog.pick_file(answer);
    }
    receiver
        .await
        .map_err(|_| local_error("dialog-failed", "the dialog closed without an answer"))
}

/// Ask the sidecar for a grant of `kind` for a picked path.
async fn issue(
    supervisor: &Supervisor,
    kind: GrantKind,
    picked: FilePath,
    timeout: Duration,
) -> Result<PickedGrant, CommandError> {
    let path = picked.into_path().map_err(|_| {
        local_error(
            "dialog-failed",
            "the dialog returned something that is not a path",
        )
    })?;
    let path = path
        .to_str()
        .ok_or_else(|| local_error("dialog-failed", "the picked path is not valid Unicode"))?
        .to_owned();
    let params = serde_json::to_value(GrantsIssueParams {
        kind,
        path: path.clone(),
    })
    .map_err(|error| local_error("internal-error", error.to_string()))?;
    let raw = supervisor
        .request(MethodName::GrantsIssue, params, timeout)
        .await?;
    let issued: GrantsIssueResult = serde_json::from_value(raw)
        .map_err(|error| local_error("internal-error", error.to_string()))?;
    Ok(PickedGrant {
        grant_id: issued.grant_id,
        path,
        expires_at: issued.expires_at,
    })
}

async fn pick_and_grant(
    window: &WebviewWindow,
    supervisor: &Supervisor,
    kind: GrantKind,
) -> Result<Option<PickedGrant>, CommandError> {
    let (title, folder) = match kind {
        GrantKind::ProjectLocation => ("Choose a folder for the new project", true),
        GrantKind::ProjectsFolder => ("Choose where Frisket keeps your projects", true),
        GrantKind::ClaudeCli => ("Choose the Claude CLI", false),
    };
    let mut dialog = window.dialog().file().set_parent(window).set_title(title);
    if !folder && cfg!(windows) {
        dialog = dialog.add_filter("Programs", &["exe", "cmd"]);
    }
    match pick(dialog, folder).await? {
        Some(picked) => Ok(Some(
            issue(supervisor, kind, picked, REQUEST_TIMEOUT).await?,
        )),
        None => Ok(None),
    }
}

/// The folder for one new project (`projects.create` with `{ kind: 'picked', grantId }`).
/// `None` when the person cancels.
#[tauri::command]
pub async fn pick_project_location(
    window: WebviewWindow,
    supervisor: State<'_, Supervisor>,
) -> Result<Option<PickedGrant>, CommandError> {
    pick_and_grant(&window, &supervisor, GrantKind::ProjectLocation).await
}

/// The projects folder (`settings.update` with `projectsFolder: { grantId }`).
#[tauri::command]
pub async fn pick_projects_folder(
    window: WebviewWindow,
    supervisor: State<'_, Supervisor>,
) -> Result<Option<PickedGrant>, CommandError> {
    pick_and_grant(&window, &supervisor, GrantKind::ProjectsFolder).await
}

/// The Claude CLI executable (`providers.detect` with `candidateGrantId`, then `settings.update`
/// with `claudePath: { grantId }`).
#[tauri::command]
pub async fn pick_claude_cli(
    window: WebviewWindow,
    supervisor: State<'_, Supervisor>,
) -> Result<Option<PickedGrant>, CommandError> {
    pick_and_grant(&window, &supervisor, GrantKind::ClaudeCli).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grants_issue_is_shell_only_and_the_methods_that_take_grants_are_not() {
        assert!(is_shell_only(MethodName::GrantsIssue));
        for method in [
            MethodName::ProjectsCreate,
            MethodName::SettingsUpdate,
            MethodName::ProvidersDetect,
            MethodName::ProvidersList,
        ] {
            assert!(!is_shell_only(method), "{method:?}");
        }
    }

    #[test]
    fn the_refusal_names_the_method_and_no_detail_code() {
        let error = serde_json::to_value(shell_only_error(MethodName::GrantsIssue)).unwrap();
        assert_eq!(
            error,
            serde_json::json!({
                "code": "shell-only",
                "message": "grants.issue can only be called by the desktop shell",
            })
        );
    }
}
