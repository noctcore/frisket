use std::path::PathBuf;
use std::process::Stdio;

use tokio::io::{AsyncRead, AsyncWrite};
use tokio::process::{Child, Command};

/// Base name of the compiled sidecar. Tauri's `externalBin` copies
/// `binaries/frisket-sidecar-<target-triple>` next to the app executable under this name.
const SIDECAR_BIN: &str = "frisket-sidecar";

/// The pipes of a launched sidecar. `child` is `None` for in-memory test sidecars.
pub struct Launched {
    pub stdin: Box<dyn AsyncWrite + Send + Unpin>,
    pub stdout: Box<dyn AsyncRead + Send + Unpin>,
    pub stderr: Option<Box<dyn AsyncRead + Send + Unpin>>,
    pub child: Option<Child>,
    /// Kept alive for as long as the sidecar runs. On Windows it is the job object that kills the
    /// sidecar's whole process tree when dropped; the supervisor drops it after reaping the child.
    pub guard: Option<Box<dyn Send>>,
}

/// Starts one sidecar instance. The supervisor calls it again after a crash.
pub trait Launcher: Send + Sync + 'static {
    fn launch(&self) -> std::io::Result<Launched>;
}

/// How the real sidecar is started.
#[derive(Debug, Clone)]
pub enum ProcessLauncher {
    /// A packaged app: the compiled sidecar that sits next to the executable.
    Bundled(PathBuf),
    /// Development only: `bun run` against the TypeScript entry in the repository. The variant
    /// does not exist in release builds, so a packaged app can never run `bun` from PATH or point
    /// at the build machine's source tree.
    #[cfg(debug_assertions)]
    Dev { bun: String, entry: PathBuf },
    /// Release build without its bundled sidecar. Launching fails with a clear error, which the
    /// supervisor reports as `failed`.
    #[cfg(not(debug_assertions))]
    Missing(PathBuf),
}

impl ProcessLauncher {
    /// Prefer a compiled sidecar next to the executable. Debug builds fall back to the source.
    pub fn detect() -> Self {
        Self::select(bundled_sidecar_path())
    }

    /// Pick the launcher given the bundled sidecar, if one was found.
    pub fn select(bundled: Option<PathBuf>) -> Self {
        if let Some(path) = bundled {
            return Self::Bundled(path);
        }
        #[cfg(debug_assertions)]
        {
            Self::Dev {
                bun: std::env::var("FRISKET_BUN").unwrap_or_else(|_| "bun".to_string()),
                entry: dev_entry(),
            }
        }
        #[cfg(not(debug_assertions))]
        {
            Self::Missing(
                expected_sidecar_path().unwrap_or_else(|| PathBuf::from(sidecar_file_name())),
            )
        }
    }

    fn command(&self) -> std::io::Result<Command> {
        match self {
            Self::Bundled(path) => Ok(Command::new(path)),
            #[cfg(debug_assertions)]
            Self::Dev { bun, entry } => {
                let mut command = Command::new(bun);
                command.arg("run").arg(entry);
                Ok(command)
            }
            #[cfg(not(debug_assertions))]
            Self::Missing(path) => Err(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                format!(
                    "the bundled sidecar is missing at {}; build the app with \
                     `pnpm --filter @frisket/desktop build:app`",
                    path.display()
                ),
            )),
        }
    }
}

impl Launcher for ProcessLauncher {
    fn launch(&self) -> std::io::Result<Launched> {
        spawn_command(self.command()?)
    }
}

/// The environment variable that tells the sidecar where the bundled templates are.
pub const TEMPLATES_DIR_ENV: &str = "FRISKET_TEMPLATES_DIR";

/// The environment variable that names the studio's origin when it is not one of the packaged
/// app's own (`pnpm tauri dev` serves the shell from its dev URL). The proofs' dev servers let only
/// the studio's origins frame them and talk to their selection overlay.
pub const STUDIO_ORIGIN_ENV: &str = "FRISKET_STUDIO_ORIGIN";

/// The real sidecar plus the environment the shell gives it.
#[derive(Debug, Clone)]
pub struct SidecarLaunch {
    pub launcher: ProcessLauncher,
    /// Passed as `FRISKET_TEMPLATES_DIR`; `None` leaves the sidecar on the repository templates.
    pub templates_dir: Option<PathBuf>,
    /// Passed as `FRISKET_STUDIO_ORIGIN`; only the dev launcher gets one.
    pub studio_origin: Option<String>,
}

impl SidecarLaunch {
    /// A bundled sidecar always gets `<resource_dir>/templates`, even when that folder is missing,
    /// so the sidecar reports it at create instead of falling back to a path that only exists on
    /// the build machine. The dev launcher reads the repository's `templates/` and gets nothing,
    /// but it gets `dev_origin` (the dev URL's origin, where the shell runs in `pnpm tauri dev`).
    pub fn new(
        launcher: ProcessLauncher,
        resource_dir: Option<PathBuf>,
        dev_origin: Option<String>,
    ) -> Self {
        let (templates_dir, studio_origin) = match &launcher {
            ProcessLauncher::Bundled(_) => (resource_dir.map(|dir| dir.join("templates")), None),
            #[cfg(debug_assertions)]
            ProcessLauncher::Dev { .. } => (None, dev_origin),
            #[cfg(not(debug_assertions))]
            ProcessLauncher::Missing(_) => (None, None),
        };
        #[cfg(not(debug_assertions))]
        let _ = dev_origin;
        Self {
            launcher,
            templates_dir,
            studio_origin,
        }
    }
}

impl Launcher for SidecarLaunch {
    fn launch(&self) -> std::io::Result<Launched> {
        self.spawn(self.launcher.command()?)
    }
}

impl SidecarLaunch {
    /// Adds the shell's environment to `command` and spawns it.
    fn spawn(&self, mut command: Command) -> std::io::Result<Launched> {
        if let Some(dir) = &self.templates_dir {
            command.env(TEMPLATES_DIR_ENV, dir);
        }
        // An inherited value (say from `launchctl setenv`) never reaches a packaged app's proofs.
        match &self.studio_origin {
            Some(origin) => command.env(STUDIO_ORIGIN_ENV, origin),
            None => command.env_remove(STUDIO_ORIGIN_ENV),
        };
        spawn_command(command)
    }
}

/// Spawn `command` with piped stdio. On Windows the child joins a new kill-on-close job object
/// right after spawn, so no grandchild outlives it.
fn spawn_command(mut command: Command) -> std::io::Result<Launched> {
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        // CREATE_NO_WINDOW: no console window flashes up for the sidecar.
        command.creation_flags(0x0800_0000);
    }
    let mut child = command.spawn()?;
    let guard = tie_to_job(&child);
    let missing = || std::io::Error::other("sidecar pipe unavailable");
    let stdin = child.stdin.take().ok_or_else(missing)?;
    let stdout = child.stdout.take().ok_or_else(missing)?;
    let stderr = child.stderr.take().ok_or_else(missing)?;
    Ok(Launched {
        stdin: Box::new(stdin),
        stdout: Box::new(stdout),
        stderr: Some(Box::new(stderr)),
        child: Some(child),
        guard,
    })
}

/// Windows: put the freshly spawned child into a job object and return the owning guard. A failure
/// is logged and the sidecar still runs, only without the grandchild cleanup.
#[cfg(windows)]
fn tie_to_job(child: &Child) -> Option<Box<dyn Send>> {
    let handle = child.raw_handle()?;
    let tied = super::job::JobObject::new().and_then(|job| job.assign(handle).map(|()| job));
    match tied {
        Ok(job) => Some(Box::new(job)),
        Err(error) => {
            tracing::warn!(target: "sidecar", %error, "could not tie the sidecar to a job object");
            None
        }
    }
}

#[cfg(not(windows))]
fn tie_to_job(_child: &Child) -> Option<Box<dyn Send>> {
    None
}

fn sidecar_file_name() -> String {
    if cfg!(windows) {
        format!("{SIDECAR_BIN}.exe")
    } else {
        SIDECAR_BIN.to_string()
    }
}

fn expected_sidecar_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    Some(exe.parent()?.join(sidecar_file_name()))
}

fn bundled_sidecar_path() -> Option<PathBuf> {
    expected_sidecar_path().filter(|path| path.is_file())
}

/// The TypeScript entry, resolved from this crate's location at build time. Compiled into debug
/// builds only, so no release binary carries the build machine's source path.
#[cfg(debug_assertions)]
pub fn dev_entry() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("sidecar")
        .join("src")
        .join("main.ts")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_bundled_sidecar_always_wins() {
        let path = PathBuf::from("/app/frisket-sidecar");
        assert!(matches!(
            ProcessLauncher::select(Some(path.clone())),
            ProcessLauncher::Bundled(found) if found == path
        ));
    }

    #[test]
    fn without_a_bundled_sidecar_only_debug_builds_run_the_source() {
        let launcher = ProcessLauncher::select(None);
        #[cfg(debug_assertions)]
        assert!(matches!(launcher, ProcessLauncher::Dev { .. }));
        #[cfg(not(debug_assertions))]
        assert!(matches!(launcher, ProcessLauncher::Missing(_)));
    }

    #[test]
    fn only_a_bundled_sidecar_gets_the_resource_templates_folder() {
        let resources = PathBuf::from("/app/Resources");
        let bundled = SidecarLaunch::new(
            ProcessLauncher::Bundled(PathBuf::from("/app/frisket-sidecar")),
            Some(resources.clone()),
            Some("http://127.0.0.1:5173".to_string()),
        );
        assert_eq!(bundled.templates_dir, Some(resources.join("templates")));
        assert_eq!(bundled.studio_origin, None);
        let source = SidecarLaunch::new(
            ProcessLauncher::select(None),
            Some(resources),
            Some("http://127.0.0.1:5173".to_string()),
        );
        assert_eq!(source.templates_dir, None);
        #[cfg(debug_assertions)]
        assert_eq!(
            source.studio_origin.as_deref(),
            Some("http://127.0.0.1:5173")
        );
        #[cfg(not(debug_assertions))]
        assert_eq!(source.studio_origin, None);
    }

    /// The variable reaches the spawned process: a stand-in sidecar prints it and exits.
    #[cfg(unix)]
    #[tokio::test]
    async fn the_templates_folder_reaches_the_sidecar_environment() {
        use std::os::unix::fs::PermissionsExt;
        use tokio::io::AsyncReadExt;

        let dir = std::env::temp_dir().join(format!("frisket-env-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp folder");
        let script = dir.join("frisket-sidecar");
        std::fs::write(
            &script,
            "#!/bin/sh\nprintf '%s' \"$FRISKET_TEMPLATES_DIR\"\n",
        )
        .expect("write the stand-in");
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755))
            .expect("make it executable");
        let launch = SidecarLaunch::new(ProcessLauncher::Bundled(script), Some(dir.clone()), None);
        let mut launched = launch.launch().expect("the stand-in starts");
        let mut printed = String::new();
        launched
            .stdout
            .read_to_string(&mut printed)
            .await
            .expect("read its stdout");
        std::fs::remove_dir_all(&dir).ok();
        assert_eq!(printed, dir.join("templates").display().to_string());
    }

    /// A packaged sidecar gets no studio origin, even when the shell inherited one.
    #[cfg(unix)]
    #[tokio::test]
    async fn an_inherited_studio_origin_never_reaches_a_packaged_sidecar() {
        use std::os::unix::fs::PermissionsExt;
        use tokio::io::AsyncReadExt;

        let dir = std::env::temp_dir().join(format!("frisket-origin-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp folder");
        let script = dir.join("frisket-sidecar");
        std::fs::write(
            &script,
            "#!/bin/sh\nprintf '%s' \"${FRISKET_STUDIO_ORIGIN-unset}\"\n",
        )
        .expect("write the stand-in");
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755))
            .expect("make it executable");
        let launch = SidecarLaunch::new(ProcessLauncher::Bundled(script), Some(dir.clone()), None);
        let mut command = launch.launcher.command().expect("a command");
        // Stand in for an inherited value: set it on the command before the launch adds its own.
        command.env(STUDIO_ORIGIN_ENV, "http://127.0.0.1:9");
        let mut launched = launch.spawn(command).expect("the stand-in starts");
        let mut printed = String::new();
        launched
            .stdout
            .read_to_string(&mut printed)
            .await
            .expect("read its stdout");
        std::fs::remove_dir_all(&dir).ok();
        assert_eq!(printed, "unset");
    }

    #[cfg(not(debug_assertions))]
    #[test]
    fn a_missing_sidecar_fails_to_launch_with_a_clear_error() {
        let error = ProcessLauncher::select(None)
            .launch()
            .err()
            .expect("launch must fail");
        assert_eq!(error.kind(), std::io::ErrorKind::NotFound);
        assert!(error.to_string().contains("bundled sidecar"));
    }
}

/// Windows only: the real job object, against a child that starts a grandchild.
#[cfg(all(test, windows))]
mod job_tests {
    use std::path::Path;
    use std::sync::Arc;
    use std::time::Duration;

    use super::*;
    use crate::sidecar::{RestartPolicy, Supervisor};

    /// Environment variable that turns [`job_tree_child`] from a no-op into the sidecar stand-in.
    const CHILD_DIR_ENV: &str = "FRISKET_JOB_TEST_DIR";
    /// Upper bound for every wait on a process that has to start; generous because a loaded CI
    /// runner can be slow, but a hang still ends in a clear failure.
    const START_BUDGET: Duration = Duration::from_secs(60);

    /// Launches this test binary itself as the sidecar stand-in, directly (no shell in between, so
    /// nothing depends on how long a shell takes to start). It starts a long-running grandchild
    /// and writes its pid to `grandchild.pid` in `dir`, and never answers the sidecar protocol.
    struct TreeLauncher {
        dir: PathBuf,
    }

    impl Launcher for TreeLauncher {
        fn launch(&self) -> std::io::Result<Launched> {
            // A relaunch (the supervisor restarts a crashed sidecar) must not see the previous
            // stand-in's handshake or pid.
            for name in ["go", "grandchild.pid", "grandchild.pid.tmp"] {
                match std::fs::remove_file(self.dir.join(name)) {
                    Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                        return Err(error)
                    }
                    _ => {}
                }
            }
            let mut command = Command::new(std::env::current_exe()?);
            command
                .args([
                    "--ignored",
                    "--exact",
                    "sidecar::launcher::job_tests::job_tree_child",
                    "--test-threads=1",
                ])
                .env(CHILD_DIR_ENV, &self.dir);
            let launched = spawn_command(command)?;
            // The child waits for this file before it starts the grandchild, so the grandchild
            // is always created after the child joined the job object and never races it.
            std::fs::write(self.dir.join("go"), "go")?;
            Ok(launched)
        }
    }

    /// The sidecar stand-in. Under a normal test run it does nothing; the launcher runs it with
    /// [`CHILD_DIR_ENV`] set.
    #[test]
    #[ignore = "helper process for shutdown_kills_the_sidecar_and_its_grandchild"]
    fn job_tree_child() {
        let Some(dir) = std::env::var_os(CHILD_DIR_ENV).map(PathBuf::from) else {
            return;
        };
        let started = std::time::Instant::now();
        while !dir.join("go").exists() {
            assert!(
                started.elapsed() < START_BUDGET,
                "the launcher never said go"
            );
            std::thread::sleep(Duration::from_millis(20));
        }
        let mut grandchild = std::process::Command::new("ping")
            .args(["-n", "120", "127.0.0.1"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("ping starts");
        // Written under another name and renamed, so the test never reads a half-written pid.
        let pending = dir.join("grandchild.pid.tmp");
        std::fs::write(&pending, grandchild.id().to_string()).expect("the pid file is written");
        std::fs::rename(&pending, dir.join("grandchild.pid")).expect("the pid file is renamed");
        // Stays alive as long as the grandchild does (about two minutes unless the job kills it).
        let _ = grandchild.wait();
    }

    fn pid_is_running(pid: u32) -> bool {
        let out = std::process::Command::new("tasklist")
            .args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"])
            .output()
            .expect("tasklist runs");
        String::from_utf8_lossy(&out.stdout).contains(&format!("\"{pid}\""))
    }

    async fn read_pid(file: &Path) -> u32 {
        let started = std::time::Instant::now();
        while started.elapsed() < START_BUDGET {
            if let Ok(text) = std::fs::read_to_string(file) {
                if let Ok(pid) = text.trim().parse() {
                    return pid;
                }
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!(
            "the grandchild never reported its pid within {} s",
            START_BUDGET.as_secs()
        );
    }

    /// Removes the temp folder and ends the grandchild when the test ends, even when it fails.
    struct Cleanup {
        dir: PathBuf,
        grandchild: std::cell::Cell<Option<u32>>,
    }

    impl Drop for Cleanup {
        fn drop(&mut self) {
            if let Some(pid) = self.grandchild.get() {
                let _ = std::process::Command::new("taskkill")
                    .args(["/F", "/T", "/PID", &pid.to_string()])
                    .output();
            }
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    async fn gone(pid: u32) -> bool {
        for _ in 0..100 {
            if !pid_is_running(pid) {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        false
    }

    #[tokio::test]
    async fn shutdown_kills_the_sidecar_and_its_grandchild() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_nanos());
        let dir = std::env::temp_dir().join(format!("frisket-job-{}-{nanos}", std::process::id()));
        // A folder left by a hard-killed earlier run must not leak its pid file into this one.
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let cleanup = Cleanup {
            dir: dir.clone(),
            grandchild: std::cell::Cell::new(None),
        };
        let pid_file = dir.join("grandchild.pid");
        let supervisor = Supervisor::new(
            TreeLauncher { dir: dir.clone() },
            Arc::new(|_| {}),
            RestartPolicy::default(),
        );
        let running = tokio::spawn(supervisor.clone().run());

        let grandchild = read_pid(&pid_file).await;
        cleanup.grandchild.set(Some(grandchild));
        assert!(pid_is_running(grandchild), "the grandchild starts alive");

        supervisor.shutdown(Duration::from_millis(500)).await;
        tokio::time::timeout(Duration::from_secs(10), running)
            .await
            .expect("the supervisor stops after shutdown")
            .expect("the supervisor task does not panic");

        assert!(
            gone(grandchild).await,
            "the grandchild must die with the sidecar"
        );
    }
}
