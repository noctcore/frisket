//! Windows only: a job object that ties the sidecar and everything it starts to the app.
//!
//! Killing a Windows process does not kill its children, so a hard kill of the sidecar would
//! orphan the agent CLI's tool shells and MCP servers. A job object with
//! `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` kills every process in it when its last handle closes,
//! which also happens when the app itself dies. Processes the sidecar spawns join its job by
//! default. macOS and Linux have no equivalent here and are unchanged.

use std::io;
use std::mem::size_of;
use std::os::windows::io::RawHandle;

use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};

/// Owns a job object handle. Dropping it closes the handle, which kills the job's processes.
pub struct JobObject(HANDLE);

// SAFETY: a job handle is a process-wide kernel handle, valid on any thread.
unsafe impl Send for JobObject {}

impl JobObject {
    /// Create an unnamed job that kills its processes when this handle closes.
    pub fn new() -> io::Result<Self> {
        // SAFETY: null attributes and name are allowed; the result is checked below.
        let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        // From here `job` owns the handle, so every error path closes it.
        let job = Self(handle);
        // SAFETY: an all-zero struct is a valid starting value for this plain C struct.
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        // SAFETY: `info` outlives the call and the size matches the information class.
        let set = unsafe {
            SetInformationJobObject(
                job.0,
                JobObjectExtendedLimitInformation,
                std::ptr::from_ref(&info).cast(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };
        if set == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(job)
    }

    /// Put a running process into the job.
    pub fn assign(&self, process: RawHandle) -> io::Result<()> {
        // SAFETY: the caller passes a live process handle; the job handle is owned by `self`.
        if unsafe { AssignProcessToJobObject(self.0, process as HANDLE) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
}

impl Drop for JobObject {
    fn drop(&mut self) {
        // SAFETY: the handle is valid and closed exactly once.
        unsafe { CloseHandle(self.0) };
    }
}
