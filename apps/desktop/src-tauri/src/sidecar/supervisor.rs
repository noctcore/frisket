use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::{oneshot, watch, Notify};

use super::framing::{read_capped_line, WireLine, MAX_LINE_BYTES};
use super::launcher::Launcher;
use crate::contracts::{
    MethodName, RequestEnvelope, RequestEnvelopeKind, SidecarEvent, SidecarOutbound, WireError,
    PROTOCOL_VERSION,
};

/// How long a request waits for its response before it fails with [`SidecarError::Timeout`].
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

/// How long a request that can snapshot, capture or restore a project folder waits. The sidecar
/// bounds each such call as a whole at 240 s, so it always answers before the relay gives up.
pub const PROJECT_TREE_REQUEST_TIMEOUT: Duration = Duration::from_secs(300);

/// The relay timeout for one method: the longer one for every method whose handler can hash or
/// rewrite a project folder (a turn's snapshot, the proposals, crash recovery on open).
pub fn request_timeout(method: MethodName) -> Duration {
    match method {
        MethodName::SessionSend
        | MethodName::ProjectsOpen
        | MethodName::ProposalsList
        | MethodName::ProposalsApply
        | MethodName::ProposalsDiscard
        | MethodName::ProposalsCompare => PROJECT_TREE_REQUEST_TIMEOUT,
        _ => REQUEST_TIMEOUT,
    }
}

/// How long [`Supervisor::shutdown`] waits for the sidecar to exit on its own (closing its
/// sessions and their agent processes) before it kills it.
pub const SHUTDOWN_GRACE: Duration = Duration::from_secs(5);

/// Where the sidecar process is in its life. Sent to the UI on every change.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "kebab-case")]
pub enum SidecarStatus {
    Starting,
    #[serde(rename_all = "camelCase")]
    Ready {
        protocol_version: u64,
        sidecar_version: String,
    },
    Restarting {
        attempt: u32,
    },
    Stopped,
    Failed {
        message: String,
    },
}

/// What the supervisor reports to its owner: sidecar events and status changes. Each one is
/// sent once and moved, so the size gap between the variants is not worth a box.
#[derive(Debug, Clone)]
#[allow(clippy::large_enum_variant)]
pub enum SupervisorEvent {
    Sidecar(SidecarEvent),
    Status(SidecarStatus),
}

pub type EventSink = Arc<dyn Fn(SupervisorEvent) + Send + Sync>;

#[derive(Debug, Clone, PartialEq)]
pub enum SidecarError {
    /// No sidecar is running (it is starting, restarting, or gave up).
    NotRunning,
    /// The sidecar exited before it answered.
    Exited,
    Timeout,
    Io(String),
    /// The sidecar answered with an error envelope.
    Remote(WireError),
}

impl SidecarError {
    /// A stable code for the UI, matching the wire error codes where one applies.
    pub fn code(&self) -> String {
        match self {
            Self::NotRunning => "sidecar-not-running".into(),
            Self::Exited => "sidecar-exited".into(),
            Self::Timeout => "timeout".into(),
            Self::Io(_) => "io-error".into(),
            Self::Remote(error) => serde_json::to_value(error.code)
                .ok()
                .and_then(|value| value.as_str().map(str::to_owned))
                .unwrap_or_else(|| "internal-error".into()),
        }
    }

    pub fn message(&self) -> String {
        match self {
            Self::NotRunning => "the sidecar is not running".into(),
            Self::Exited => "the sidecar exited before answering".into(),
            Self::Timeout => "the sidecar did not answer in time".into(),
            Self::Io(message) => message.clone(),
            Self::Remote(error) => error.message.clone(),
        }
    }
}

/// Restart behaviour after the sidecar exits on its own.
#[derive(Debug, Clone, Copy)]
pub struct RestartPolicy {
    /// Consecutive restarts allowed before the supervisor gives up.
    pub max_restarts: u32,
    /// Delay before restart `n` is `backoff * n`.
    pub backoff: Duration,
    /// A run that lasted this long resets the consecutive restart count.
    pub stable_after: Duration,
}

impl Default for RestartPolicy {
    fn default() -> Self {
        Self {
            max_restarts: 3,
            backoff: Duration::from_millis(500),
            stable_after: Duration::from_secs(30),
        }
    }
}

type Reply = Result<Value, SidecarError>;
type Writer = Box<dyn AsyncWrite + Send + Unpin>;

struct Inner {
    launcher: Box<dyn Launcher>,
    sink: EventSink,
    policy: RestartPolicy,
    stdin: tokio::sync::Mutex<Option<Writer>>,
    pending: Mutex<HashMap<String, oneshot::Sender<Reply>>>,
    status: watch::Sender<SidecarStatus>,
    next_id: AtomicU64,
    shutting_down: AtomicBool,
    /// True from a launch until that sidecar has exited and been reaped.
    alive: watch::Sender<bool>,
    /// Tells the run loop to stop reading and kill the current sidecar.
    kill: Notify,
}

/// Owns the sidecar process. Cheap to clone; every clone talks to the same process.
#[derive(Clone)]
pub struct Supervisor {
    inner: Arc<Inner>,
}

impl Supervisor {
    pub fn new(launcher: impl Launcher, sink: EventSink, policy: RestartPolicy) -> Self {
        Self {
            inner: Arc::new(Inner {
                launcher: Box::new(launcher),
                sink,
                policy,
                stdin: tokio::sync::Mutex::new(None),
                pending: Mutex::new(HashMap::new()),
                status: watch::Sender::new(SidecarStatus::Starting),
                next_id: AtomicU64::new(1),
                shutting_down: AtomicBool::new(false),
                alive: watch::Sender::new(false),
                kill: Notify::new(),
            }),
        }
    }

    pub fn status(&self) -> SidecarStatus {
        self.inner.status.borrow().clone()
    }

    /// Launch the sidecar and keep it running until [`shutdown`](Self::shutdown) or until the
    /// restart policy gives up. Spawn this once on the async runtime.
    pub async fn run(self) {
        let mut attempts: u32 = 0;
        loop {
            if self.stopping() {
                break;
            }
            let started = Instant::now();
            match self.inner.launcher.launch() {
                Ok(launched) => {
                    // Bind the job guard on purpose: it must outlive `reap`, so the job (and the
                    // sidecar's process tree) stays alive until the child has been reaped.
                    let _job = launched.guard;
                    self.inner.alive.send_replace(true);
                    *self.inner.stdin.lock().await = Some(launched.stdin);
                    if let Some(stderr) = launched.stderr {
                        tokio::spawn(forward_stderr(stderr));
                    }
                    let killed = tokio::select! {
                        () = self.read_stdout(launched.stdout) => false,
                        () = self.inner.kill.notified() => true,
                    };
                    self.inner.stdin.lock().await.take();
                    self.fail_pending(SidecarError::Exited);
                    if let Some(child) = launched.child {
                        reap(child, killed).await;
                    }
                    self.inner.alive.send_replace(false);
                    if killed {
                        tracing::warn!(target: "sidecar", "killed the sidecar after the shutdown grace period");
                    } else {
                        tracing::warn!(target: "sidecar", "sidecar stdout closed");
                    }
                }
                Err(error) => {
                    tracing::error!(target: "sidecar", %error, "failed to launch the sidecar");
                }
            }
            if self.stopping() {
                break;
            }
            if started.elapsed() >= self.inner.policy.stable_after {
                attempts = 0;
            }
            attempts += 1;
            if attempts > self.inner.policy.max_restarts {
                self.set_status(SidecarStatus::Failed {
                    message: format!(
                        "the sidecar exited {} times in a row",
                        self.inner.policy.max_restarts + 1
                    ),
                });
                return;
            }
            self.set_status(SidecarStatus::Restarting { attempt: attempts });
            tokio::time::sleep(self.inner.policy.backoff * attempts).await;
            self.set_status(SidecarStatus::Starting);
        }
        self.set_status(SidecarStatus::Stopped);
    }

    /// Send one request and wait for its response. A request made while the sidecar is still
    /// starting waits for its handshake, within the same timeout.
    pub async fn request(
        &self,
        method: MethodName,
        params: Value,
        timeout: Duration,
    ) -> Result<Value, SidecarError> {
        let deadline = Instant::now() + timeout;
        self.wait_until_settled(timeout).await?;
        let id = format!("r{}", self.inner.next_id.fetch_add(1, Ordering::Relaxed));
        let envelope = RequestEnvelope {
            v: PROTOCOL_VERSION,
            kind: RequestEnvelopeKind::Request,
            id: id.clone(),
            method,
            params,
        };
        let mut line = serde_json::to_string(&envelope)
            .map_err(|error| SidecarError::Io(error.to_string()))?;
        line.push('\n');
        let (sender, receiver) = oneshot::channel();
        lock(&self.inner.pending).insert(id.clone(), sender);
        if let Err(error) = self.write_line(&line).await {
            lock(&self.inner.pending).remove(&id);
            return Err(error);
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        match tokio::time::timeout(remaining, receiver).await {
            Ok(Ok(reply)) => reply,
            Ok(Err(_)) => Err(SidecarError::Exited),
            Err(_) => {
                lock(&self.inner.pending).remove(&id);
                Err(SidecarError::Timeout)
            }
        }
    }

    /// Stop for good. Closes the sidecar's stdin so it can close its sessions and exit, waits up
    /// to `grace` for that, then kills it. Restarts stop either way.
    pub async fn shutdown(&self, grace: Duration) {
        self.inner.shutting_down.store(true, Ordering::SeqCst);
        if let Some(mut stdin) = self.inner.stdin.lock().await.take() {
            let _ = stdin.shutdown().await;
        }
        self.fail_pending(SidecarError::NotRunning);
        let mut alive = self.inner.alive.subscribe();
        let exited = tokio::time::timeout(grace, alive.wait_for(|alive| !*alive))
            .await
            .is_ok();
        if !exited {
            self.inner.kill.notify_one();
            let _ = tokio::time::timeout(REAP_TIMEOUT, alive.wait_for(|alive| !*alive)).await;
        }
    }

    async fn wait_until_settled(&self, timeout: Duration) -> Result<(), SidecarError> {
        let mut status = self.inner.status.subscribe();
        let settled = status.wait_for(|status| {
            !matches!(
                status,
                SidecarStatus::Starting | SidecarStatus::Restarting { .. }
            )
        });
        let ready = match tokio::time::timeout(timeout, settled).await {
            Ok(Ok(status)) => matches!(*status, SidecarStatus::Ready { .. }),
            Ok(Err(_)) => false,
            Err(_) => return Err(SidecarError::Timeout),
        };
        if ready {
            Ok(())
        } else {
            Err(SidecarError::NotRunning)
        }
    }

    fn stopping(&self) -> bool {
        self.inner.shutting_down.load(Ordering::SeqCst)
    }

    async fn write_line(&self, line: &str) -> Result<(), SidecarError> {
        let mut guard = self.inner.stdin.lock().await;
        let stdin = guard.as_mut().ok_or(SidecarError::NotRunning)?;
        let io = |error: std::io::Error| SidecarError::Io(error.to_string());
        stdin.write_all(line.as_bytes()).await.map_err(io)?;
        stdin.flush().await.map_err(io)
    }

    async fn read_stdout(&self, stdout: Box<dyn AsyncRead + Send + Unpin>) {
        let mut reader = BufReader::new(stdout);
        loop {
            match read_capped_line(&mut reader, MAX_LINE_BYTES).await {
                Ok(WireLine::Line(line)) => self.handle_line(&line),
                Ok(WireLine::Oversized(bytes)) => {
                    tracing::warn!(target: "sidecar", bytes, "dropped an oversized sidecar line");
                }
                Ok(WireLine::Eof) => return,
                Err(error) => {
                    tracing::error!(target: "sidecar", %error, "reading sidecar stdout failed");
                    return;
                }
            }
        }
    }

    fn handle_line(&self, line: &str) {
        let message: SidecarOutbound = match serde_json::from_str(line) {
            Ok(message) => message,
            Err(error) => {
                tracing::warn!(target: "sidecar", %error, "ignoring a line that is not a sidecar message");
                return;
            }
        };
        let (version, id) = match &message {
            SidecarOutbound::Response(response) => (response.v, Some(response.id.clone())),
            SidecarOutbound::Error(envelope) => (envelope.v, envelope.id.clone()),
            SidecarOutbound::Event(envelope) => (envelope.v, None),
        };
        if version != PROTOCOL_VERSION {
            tracing::warn!(target: "sidecar", version, "dropping an envelope of another protocol version");
            if let Some(id) = id {
                self.complete(
                    &id,
                    Err(SidecarError::Io(format!(
                        "the sidecar replied in protocol version {version}, this app speaks {PROTOCOL_VERSION}"
                    ))),
                );
            }
            return;
        }
        match message {
            SidecarOutbound::Response(response) => self.complete(&response.id, Ok(response.result)),
            SidecarOutbound::Error(envelope) => match envelope.id {
                Some(id) => self.complete(&id, Err(SidecarError::Remote(envelope.error))),
                None => tracing::warn!(
                    target: "sidecar",
                    message = %envelope.error.message,
                    "sidecar reported an error without a request id"
                ),
            },
            SidecarOutbound::Event(envelope) => {
                if let SidecarEvent::SidecarReady(ready) = &envelope.event {
                    self.on_ready(ready.protocol_version, &ready.sidecar_version);
                }
                (self.inner.sink)(SupervisorEvent::Sidecar(envelope.event));
            }
        }
    }

    fn on_ready(&self, protocol_version: u64, sidecar_version: &str) {
        if protocol_version != u64::from(PROTOCOL_VERSION) {
            self.set_status(SidecarStatus::Failed {
                message: format!(
                    "the sidecar speaks protocol {protocol_version}, this app speaks {PROTOCOL_VERSION}"
                ),
            });
            return;
        }
        tracing::info!(target: "sidecar", sidecar_version, "sidecar ready");
        self.set_status(SidecarStatus::Ready {
            protocol_version,
            sidecar_version: sidecar_version.to_string(),
        });
    }

    fn complete(&self, id: &str, reply: Reply) {
        match lock(&self.inner.pending).remove(id) {
            Some(sender) => {
                let _ = sender.send(reply);
            }
            None => tracing::debug!(target: "sidecar", id, "response for an unknown request"),
        }
    }

    fn fail_pending(&self, error: SidecarError) {
        let drained: Vec<_> = lock(&self.inner.pending).drain().collect();
        for (_, sender) in drained {
            let _ = sender.send(Err(error.clone()));
        }
    }

    fn set_status(&self, status: SidecarStatus) {
        self.inner.status.send_replace(status.clone());
        (self.inner.sink)(SupervisorEvent::Status(status));
    }
}

/// How long a sidecar whose stdout closed gets to exit before it is killed, and how long a
/// shutdown waits for a killed sidecar to be reaped.
const REAP_TIMEOUT: Duration = Duration::from_secs(2);

/// Wait for a sidecar process to exit, killing it first when asked to or when it lingers after
/// closing its stdout.
async fn reap(mut child: tokio::process::Child, kill: bool) {
    if !kill {
        if let Ok(Ok(_)) = tokio::time::timeout(REAP_TIMEOUT, child.wait()).await {
            return;
        }
    }
    let _ = child.start_kill();
    let _ = child.wait().await;
}

/// A poisoned lock only means another thread panicked mid-update; the maps stay usable.
fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

async fn forward_stderr(stderr: Box<dyn AsyncRead + Send + Unpin>) {
    let mut lines = BufReader::new(stderr).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        tracing::info!(target: "sidecar", "{line}");
    }
}
