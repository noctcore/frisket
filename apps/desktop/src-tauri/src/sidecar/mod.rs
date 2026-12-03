//! The sidecar process: how it is launched, how its NDJSON stdout is framed, and the supervisor
//! that correlates requests with responses, forwards events and restarts it after a crash.

mod framing;
mod launcher;
mod supervisor;

pub use framing::{read_capped_line, WireLine, MAX_LINE_BYTES};
pub use launcher::{dev_entry, Launched, Launcher, ProcessLauncher};
pub use supervisor::{
    RestartPolicy, SidecarError, SidecarStatus, Supervisor, SupervisorEvent, REQUEST_TIMEOUT,
};

#[cfg(test)]
mod supervisor_tests;
