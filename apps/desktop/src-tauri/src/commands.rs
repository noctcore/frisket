//! The Tauri commands the UI calls. They hold no provider logic: they relay to the sidecar.

use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::contracts::{
    MethodName, ProviderErrorCode, WireErrorProjectCode, WireErrorSettingsCode,
};
use crate::sidecar::{SidecarError, SidecarStatus, Supervisor, REQUEST_TIMEOUT};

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
/// rejected here, before it reaches the sidecar.
#[tauri::command]
pub async fn sidecar_request(
    supervisor: State<'_, Supervisor>,
    method: MethodName,
    params: Value,
) -> Result<Value, CommandError> {
    Ok(supervisor.request(method, params, REQUEST_TIMEOUT).await?)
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
        ProviderErrorCode, WireError, WireErrorCode, WireErrorProjectCode, WireErrorSettingsCode,
    };
    use crate::sidecar::SidecarError;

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
