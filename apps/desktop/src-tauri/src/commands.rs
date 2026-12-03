//! The Tauri commands the UI calls. They hold no provider logic: they relay to the sidecar.

use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::contracts::MethodName;
use crate::sidecar::{SidecarError, SidecarStatus, Supervisor, REQUEST_TIMEOUT};

/// The error shape the UI receives from a failed command.
#[derive(Debug, Serialize)]
pub struct CommandError {
    pub code: String,
    pub message: String,
}

impl From<SidecarError> for CommandError {
    fn from(error: SidecarError) -> Self {
        Self {
            code: error.code(),
            message: error.message(),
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
