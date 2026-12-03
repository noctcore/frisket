use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream};

use super::{
    Launched, Launcher, RestartPolicy, SidecarError, SidecarStatus, Supervisor, SupervisorEvent,
};
use crate::contracts::{MethodName, SidecarEvent};

#[derive(Clone, Copy)]
enum Behaviour {
    /// Announces readiness and answers every request with its method name.
    Echo,
    /// Announces readiness, reads one request, then exits without answering.
    CrashOnFirstRequest,
    /// Exits as soon as it starts.
    ExitImmediately,
    /// Announces a protocol version this build does not speak.
    WrongProtocol,
    /// Announces readiness and never exits, even when its stdin closes.
    IgnoresStdinClose,
    /// Announces readiness, then answers with an envelope of another protocol version.
    WrongEnvelopeVersion,
}

struct FakeLauncher {
    behaviour: Behaviour,
    launches: Arc<AtomicU32>,
}

const READY: &str = r#"{"v":1,"kind":"event","event":{"type":"sidecar.ready","protocolVersion":1,"sidecarVersion":"test"}}"#;

async fn fake_sidecar(behaviour: Behaviour, stdin: DuplexStream, mut stdout: DuplexStream) {
    match behaviour {
        Behaviour::ExitImmediately => return,
        Behaviour::WrongProtocol => {
            let line = READY.replace("\"protocolVersion\":1", "\"protocolVersion\":99");
            let _ = stdout.write_all(format!("{line}\n").as_bytes()).await;
        }
        Behaviour::Echo | Behaviour::CrashOnFirstRequest | Behaviour::WrongEnvelopeVersion => {
            let _ = stdout.write_all(format!("{READY}\n").as_bytes()).await;
        }
        Behaviour::IgnoresStdinClose => {
            let _ = stdout.write_all(format!("{READY}\n").as_bytes()).await;
            drop(stdin);
            std::future::pending::<()>().await;
            drop(stdout);
            return;
        }
    }
    let mut lines = BufReader::new(stdin).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        if matches!(behaviour, Behaviour::CrashOnFirstRequest) {
            return;
        }
        let request: Value = serde_json::from_str(&line).unwrap();
        let version = if matches!(behaviour, Behaviour::WrongEnvelopeVersion) {
            2
        } else {
            1
        };
        let reply = json!({
            "v": version,
            "kind": "response",
            "id": request["id"],
            "result": { "method": request["method"] },
        });
        let event = json!({
            "v": 1,
            "kind": "event",
            "event": {
                "type": "session.event",
                "event": { "type": "text", "sessionId": "s1", "turnId": 1, "text": "hi" }
            }
        });
        let _ = stdout
            .write_all(format!("{event}\n{reply}\n").as_bytes())
            .await;
    }
}

impl Launcher for FakeLauncher {
    fn launch(&self) -> std::io::Result<Launched> {
        self.launches.fetch_add(1, Ordering::SeqCst);
        let (shell_stdin, sidecar_stdin) = tokio::io::duplex(64 * 1024);
        let (sidecar_stdout, shell_stdout) = tokio::io::duplex(64 * 1024);
        tokio::spawn(fake_sidecar(self.behaviour, sidecar_stdin, sidecar_stdout));
        Ok(Launched {
            stdin: Box::new(shell_stdin),
            stdout: Box::new(shell_stdout),
            stderr: None,
            child: None,
            guard: None,
        })
    }
}

struct Harness {
    supervisor: Supervisor,
    events: Arc<Mutex<Vec<SupervisorEvent>>>,
    launches: Arc<AtomicU32>,
}

fn start(behaviour: Behaviour, max_restarts: u32) -> Harness {
    let events = Arc::new(Mutex::new(Vec::new()));
    let launches = Arc::new(AtomicU32::new(0));
    let sink_events = events.clone();
    let supervisor = Supervisor::new(
        FakeLauncher {
            behaviour,
            launches: launches.clone(),
        },
        Arc::new(move |event| sink_events.lock().unwrap().push(event)),
        RestartPolicy {
            max_restarts,
            backoff: Duration::from_millis(1),
            stable_after: Duration::from_secs(60),
        },
    );
    tokio::spawn(supervisor.clone().run());
    Harness {
        supervisor,
        events,
        launches,
    }
}

async fn wait_for(supervisor: &Supervisor, check: impl Fn(&SidecarStatus) -> bool) {
    for _ in 0..500 {
        if check(&supervisor.status()) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    panic!("status never matched, last: {:?}", supervisor.status());
}

fn is_ready(status: &SidecarStatus) -> bool {
    matches!(status, SidecarStatus::Ready { .. })
}

#[tokio::test]
async fn correlates_responses_and_forwards_events() {
    let harness = start(Behaviour::Echo, 0);
    wait_for(&harness.supervisor, is_ready).await;
    let (detect, list) = tokio::join!(
        harness.supervisor.request(
            MethodName::ProvidersDetect,
            json!({}),
            Duration::from_secs(5)
        ),
        harness
            .supervisor
            .request(MethodName::ProvidersList, json!({}), Duration::from_secs(5)),
    );
    assert_eq!(detect.unwrap(), json!({ "method": "providers.detect" }));
    assert_eq!(list.unwrap(), json!({ "method": "providers.list" }));
    let events = harness.events.lock().unwrap().clone();
    assert!(events.iter().any(|event| matches!(
        event,
        SupervisorEvent::Sidecar(SidecarEvent::SessionEvent(_))
    )));
    assert!(events.iter().any(|event| matches!(
        event,
        SupervisorEvent::Status(SidecarStatus::Ready { sidecar_version, .. }) if sidecar_version == "test"
    )));
    harness.supervisor.shutdown(Duration::from_secs(5)).await;
    wait_for(&harness.supervisor, |status| {
        *status == SidecarStatus::Stopped
    })
    .await;
}

#[tokio::test]
async fn fails_the_pending_request_when_the_sidecar_dies_and_restarts_it() {
    let harness = start(Behaviour::CrashOnFirstRequest, 1);
    wait_for(&harness.supervisor, is_ready).await;
    let reply = harness
        .supervisor
        .request(
            MethodName::ProvidersDetect,
            json!({}),
            Duration::from_secs(5),
        )
        .await;
    assert_eq!(reply, Err(SidecarError::Exited));
    wait_for(&harness.supervisor, |_| {
        harness.launches.load(Ordering::SeqCst) == 2
    })
    .await;
    harness.supervisor.shutdown(Duration::from_secs(5)).await;
}

#[tokio::test]
async fn gives_up_after_the_restart_budget() {
    let harness = start(Behaviour::ExitImmediately, 2);
    wait_for(&harness.supervisor, |status| {
        matches!(status, SidecarStatus::Failed { .. })
    })
    .await;
    assert_eq!(harness.launches.load(Ordering::SeqCst), 3);
    let reply = harness
        .supervisor
        .request(
            MethodName::ProvidersList,
            json!({}),
            Duration::from_millis(100),
        )
        .await;
    assert_eq!(reply, Err(SidecarError::NotRunning));
}

#[tokio::test]
async fn refuses_a_sidecar_with_another_protocol_version() {
    let harness = start(Behaviour::WrongProtocol, 0);
    wait_for(&harness.supervisor, |status| {
        matches!(status, SidecarStatus::Failed { .. })
    })
    .await;
    harness.supervisor.shutdown(Duration::from_secs(5)).await;
}

#[test]
fn maps_errors_to_stable_codes() {
    assert_eq!(SidecarError::Timeout.code(), "timeout");
    assert_eq!(SidecarError::NotRunning.code(), "sidecar-not-running");
    let remote = SidecarError::Remote(crate::contracts::WireError {
        code: crate::contracts::WireErrorCode::InvalidParams,
        message: "bad".into(),
        provider_code: None,
        settings_code: None,
        project_code: None,
    });
    assert_eq!(remote.code(), "invalid-params");
    assert_eq!(remote.message(), "bad");
}

#[tokio::test]
async fn shutdown_returns_as_soon_as_the_sidecar_exits() {
    let harness = start(Behaviour::Echo, 0);
    wait_for(&harness.supervisor, is_ready).await;
    let started = std::time::Instant::now();
    tokio::time::timeout(
        Duration::from_secs(2),
        harness.supervisor.shutdown(Duration::from_secs(5)),
    )
    .await
    .expect("shutdown finishes");
    assert!(started.elapsed() < Duration::from_secs(1));
    wait_for(&harness.supervisor, |status| {
        *status == SidecarStatus::Stopped
    })
    .await;
}

#[tokio::test]
async fn shutdown_kills_a_sidecar_that_ignores_stdin_closing() {
    let harness = start(Behaviour::IgnoresStdinClose, 0);
    wait_for(&harness.supervisor, is_ready).await;
    tokio::time::timeout(
        Duration::from_secs(2),
        harness.supervisor.shutdown(Duration::from_millis(100)),
    )
    .await
    .expect("shutdown gives up waiting after the grace period");
    wait_for(&harness.supervisor, |status| {
        *status == SidecarStatus::Stopped
    })
    .await;
}

#[tokio::test]
async fn refuses_a_reply_in_another_protocol_version() {
    let harness = start(Behaviour::WrongEnvelopeVersion, 0);
    wait_for(&harness.supervisor, is_ready).await;
    let reply = harness
        .supervisor
        .request(MethodName::ProvidersList, json!({}), Duration::from_secs(2))
        .await;
    match reply {
        Err(SidecarError::Io(message)) => assert!(message.contains("protocol version 2")),
        other => panic!("expected a protocol error, got {other:?}"),
    }
}
