//! The Tauri commands the UI calls. They hold no provider logic: they relay to the sidecar.

use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::contracts::{
    MethodName, ProviderErrorCode, WireErrorProjectCode, WireErrorSettingsCode,
};
use crate::grants::{is_shell_only, shell_only_error};
use crate::sidecar::{request_timeout, SidecarError, SidecarStatus, Supervisor};

/// The error shape the UI receives from a failed command: the wire code and message, plus the
/// typed detail code a sidecar error carries (which provider, settings or project failure), so
/// the UI can explain it and offer the right next step. The sidecar keeps absolute paths out of
/// these messages; the shell adds none.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandError {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_code: Option<ProviderErrorCode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub settings_code: Option<WireErrorSettingsCode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_code: Option<WireErrorProjectCode>,
}

impl From<SidecarError> for CommandError {
    fn from(error: SidecarError) -> Self {
        let (provider_code, settings_code, project_code) = match &error {
            SidecarError::Remote(wire) => {
                (wire.provider_code, wire.settings_code, wire.project_code)
            }
            _ => (None, None, None),
        };
        Self {
            code: error.code(),
            message: error.message(),
            provider_code,
            settings_code,
            project_code,
        }
    }
}

/// Relay one request to the sidecar. `method` must be a contract method name; anything else is
/// rejected here, before it reaches the sidecar. Shell-only methods (`grants.issue`) are refused
/// too: only the shell's own native pickers call them.
#[tauri::command]
pub async fn sidecar_request(
    supervisor: State<'_, Supervisor>,
    method: MethodName,
    params: Value,
) -> Result<Value, CommandError> {
    webview_request(&supervisor, method, params).await
}

/// Everything a request from the webview goes through: `sidecar_request` is this one call, so the
/// shell-only check cannot be skipped by a change to the command.
async fn webview_request(
    supervisor: &Supervisor,
    method: MethodName,
    params: Value,
) -> Result<Value, CommandError> {
    relay(supervisor, method, params, request_timeout(method)).await
}

async fn relay(
    supervisor: &Supervisor,
    method: MethodName,
    params: Value,
    timeout: Duration,
) -> Result<Value, CommandError> {
    if is_shell_only(method) {
        return Err(shell_only_error(method));
    }
    Ok(supervisor.request(method, params, timeout).await?)
}

#[tauri::command]
pub fn sidecar_status(supervisor: State<'_, Supervisor>) -> SidecarStatus {
    supervisor.status()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::CommandError;
    use crate::contracts::{
        MethodName, ProviderErrorCode, WireError, WireErrorCode, WireErrorProjectCode,
        WireErrorSettingsCode,
    };
    use crate::sidecar::SidecarError;

    #[test]
    fn gives_project_tree_methods_the_longer_relay_timeout() {
        use crate::sidecar::{request_timeout, PROJECT_TREE_REQUEST_TIMEOUT, REQUEST_TIMEOUT};
        for method in [
            MethodName::SessionSend,
            MethodName::ProjectsOpen,
            MethodName::ProposalsList,
            MethodName::ProposalsApply,
            MethodName::ProposalsDiscard,
            MethodName::ProposalsCompare,
        ] {
            assert_eq!(
                request_timeout(method),
                PROJECT_TREE_REQUEST_TIMEOUT,
                "{method:?}"
            );
        }
        for method in [
            MethodName::SessionStart,
            MethodName::SettingsGet,
            MethodName::ProjectsList,
            MethodName::ProvidersDetect,
        ] {
            assert_eq!(request_timeout(method), REQUEST_TIMEOUT, "{method:?}");
        }
        // The sidecar's own 240 s bound must fit inside the relay's.
        assert!(PROJECT_TREE_REQUEST_TIMEOUT.as_secs() > 240);
    }

    fn relayed(error: SidecarError) -> serde_json::Value {
        serde_json::to_value(CommandError::from(error)).expect("a command error serializes")
    }

    fn remote(code: WireErrorCode, message: &str) -> WireError {
        WireError {
            code,
            message: message.into(),
            provider_code: None,
            settings_code: None,
            project_code: None,
        }
    }

    #[test]
    fn relays_the_project_code_with_the_code_and_message() {
        let error = WireError {
            project_code: Some(WireErrorProjectCode::FolderMissing),
            ..remote(
                WireErrorCode::ProjectError,
                "The project folder is gone or was moved.",
            )
        };
        assert_eq!(
            relayed(SidecarError::Remote(error)),
            json!({
                "code": "project-error",
                "message": "The project folder is gone or was moved.",
                "projectCode": "folder-missing",
            })
        );
    }

    #[test]
    fn relays_the_settings_code() {
        let error = WireError {
            settings_code: Some(WireErrorSettingsCode::SettingsFileBlocked),
            ..remote(WireErrorCode::SettingsError, "the settings file is blocked")
        };
        assert_eq!(
            relayed(SidecarError::Remote(error)),
            json!({
                "code": "settings-error",
                "message": "the settings file is blocked",
                "settingsCode": "settings-file-blocked",
            })
        );
    }

    #[test]
    fn relays_the_provider_code() {
        let error = WireError {
            provider_code: Some(ProviderErrorCode::NotInstalled),
            ..remote(WireErrorCode::ProviderError, "claude is not installed")
        };
        assert_eq!(
            relayed(SidecarError::Remote(error))["providerCode"],
            json!("not-installed")
        );
    }

    /// A supervisor that was never started: any request that reaches it fails as not running, so
    /// a `shell-only` answer proves the refusal happened before the sidecar was asked.
    fn idle_supervisor() -> crate::sidecar::Supervisor {
        crate::sidecar::Supervisor::new(
            crate::sidecar::ProcessLauncher::select(None),
            std::sync::Arc::new(|_| {}),
            crate::sidecar::RestartPolicy::default(),
        )
    }

    #[tokio::test]
    async fn the_relay_refuses_the_grant_method_before_the_sidecar() {
        let supervisor = idle_supervisor();
        let params = json!({ "kind": "project-location", "path": "/Users/me/anywhere" });
        let error = super::relay(
            &supervisor,
            crate::contracts::MethodName::GrantsIssue,
            params,
            std::time::Duration::from_millis(50),
        )
        .await
        .expect_err("grants.issue must be refused");
        assert_eq!(error.code, "shell-only");
    }

    /// The command's own path, with its real timeout: the refusal answers at once, before the
    /// supervisor (which would wait the full request timeout for a sidecar that never starts).
    #[tokio::test]
    async fn a_webview_request_for_grants_issue_is_refused_at_once() {
        let supervisor = idle_supervisor();
        let params = json!({ "kind": "claude-cli", "path": "/bin/sh" });
        let refused = tokio::time::timeout(
            std::time::Duration::from_secs(1),
            super::webview_request(
                &supervisor,
                crate::contracts::MethodName::GrantsIssue,
                params,
            ),
        )
        .await
        .expect("the refusal does not wait for the sidecar")
        .expect_err("grants.issue must be refused");
        assert_eq!(refused.code, "shell-only");
    }

    #[tokio::test]
    async fn the_relay_passes_other_methods_to_the_sidecar() {
        let supervisor = idle_supervisor();
        let error = super::relay(
            &supervisor,
            crate::contracts::MethodName::ProjectsCreate,
            json!({}),
            std::time::Duration::from_millis(50),
        )
        .await
        .expect_err("an idle supervisor cannot answer");
        assert_ne!(error.code, "shell-only");
    }

    #[test]
    fn leaves_the_detail_codes_out_when_there_are_none() {
        assert_eq!(
            relayed(SidecarError::Remote(remote(
                WireErrorCode::InvalidParams,
                "bad"
            ))),
            json!({ "code": "invalid-params", "message": "bad" })
        );
        assert_eq!(
            relayed(SidecarError::Timeout),
            json!({ "code": "timeout", "message": "the sidecar did not answer in time" })
        );
    }
}
