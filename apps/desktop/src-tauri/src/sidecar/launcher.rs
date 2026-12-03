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
    /// Development: `bun run` against the TypeScript entry in the repository.
    Dev { bun: String, entry: PathBuf },
}

impl ProcessLauncher {
    /// Prefer a compiled sidecar next to the executable; otherwise run the source with Bun.
    pub fn detect() -> Self {
        if let Some(bundled) = bundled_sidecar_path() {
            return Self::Bundled(bundled);
        }
        Self::Dev {
            bun: std::env::var("FRISKET_BUN").unwrap_or_else(|_| "bun".to_string()),
            entry: dev_entry(),
        }
    }

    fn command(&self) -> Command {
        match self {
            Self::Bundled(path) => Command::new(path),
            Self::Dev { bun, entry } => {
                let mut command = Command::new(bun);
                command.arg("run").arg(entry);
                command
            }
        }
    }
}

impl Launcher for ProcessLauncher {
    fn launch(&self) -> std::io::Result<Launched> {
        let mut command = self.command();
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

fn bundled_sidecar_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let name = if cfg!(windows) {
        format!("{SIDECAR_BIN}.exe")
    } else {
        SIDECAR_BIN.to_string()
    };
    let path = exe.parent()?.join(name);
    path.is_file().then_some(path)
}

/// The TypeScript entry, resolved from this crate's location at build time. Only meaningful for
/// development builds run from the repository.
pub fn dev_entry() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("sidecar")
        .join("src")
        .join("main.ts")
}
