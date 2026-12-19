//! The sidecar process: how it is launched, how its NDJSON stdout is framed, and the supervisor
//! that correlates requests with responses, forwards events and restarts it after a crash.

mod framing;
#[cfg(windows)]
mod job;
mod launcher;
mod supervisor;

pub use framing::{read_capped_line, WireLine, MAX_LINE_BYTES};
#[cfg(debug_assertions)]
pub use launcher::dev_entry;
pub use launcher::{Launched, Launcher, ProcessLauncher, SidecarLaunch, TEMPLATES_DIR_ENV};
pub use supervisor::{
    request_timeout, RestartPolicy, SidecarError, SidecarStatus, Supervisor, SupervisorEvent,
    PROJECT_TREE_REQUEST_TIMEOUT, REQUEST_TIMEOUT, SHUTDOWN_GRACE,
};

#[cfg(test)]
mod supervisor_tests;
