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
        let mut command = self.command()?;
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
        let missing = || std::io::Error::other("sidecar pipe unavailable");
        let stdin = child.stdin.take().ok_or_else(missing)?;
        let stdout = child.stdout.take().ok_or_else(missing)?;
        let stderr = child.stderr.take().ok_or_else(missing)?;
        Ok(Launched {
            stdin: Box::new(stdin),
            stdout: Box::new(stdout),
            stderr: Some(Box::new(stderr)),
            child: Some(child),
        })
    }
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
