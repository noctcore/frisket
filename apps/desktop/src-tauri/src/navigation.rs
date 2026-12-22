//! Which addresses the main window may load. The window is the app: it must never navigate away
//! from it (a file dropped on it, a script's `location` change, a link that slips past the UI),
//! because that would lose the app's state and could show a local file or a page in the shell.
//! A page the proof frames show lives in a frame, on the studio's loopback address.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Manager, Runtime, Url};

/// True when `url` is the app's own page (any route of it), the dev server's page, the empty
/// page, or a proof served on the loopback address (the frames' own origin).
pub fn navigation_allowed(url: &Url, dev_url: Option<&Url>) -> bool {
    match url.scheme() {
        "about" => url.as_str() == "about:blank",
        // The packaged app on macOS and Linux.
        "tauri" => url.host_str() == Some("localhost"),
        // The packaged app on Windows and Android.
        "http" | "https" if url.host_str() == Some("tauri.localhost") => true,
        "http" | "https" => {
            dev_url.is_some_and(|dev| dev.origin() == url.origin())
                || (url.scheme() == "http" && url.host_str() == Some("127.0.0.1"))
        }
        _ => false,
    }
}

/// Refuses every navigation `navigation_allowed` does not name, for every webview of the app.
pub fn guard<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("frisket-navigation")
        .on_navigation(|webview, url| {
            let dev_url = webview.app_handle().config().build.dev_url.clone();
            let allowed = navigation_allowed(url, dev_url.as_ref());
            if !allowed {
                tracing::warn!(target: "frisket", %url, "refused a navigation of the app window");
            }
            allowed
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn allowed(url: &str) -> bool {
        let dev = Url::parse("http://127.0.0.1:5173").unwrap();
        navigation_allowed(&Url::parse(url).unwrap(), Some(&dev))
    }

    #[test]
    fn allows_the_app_the_dev_server_and_a_proof_on_loopback() {
        assert!(allowed("tauri://localhost/index.html"));
        assert!(allowed("http://tauri.localhost/projects/a/design"));
        assert!(allowed("https://tauri.localhost/"));
        assert!(allowed("http://127.0.0.1:5173/projects/a"));
        assert!(allowed("http://127.0.0.1:5311/"));
        assert!(allowed("about:blank"));
    }

    #[test]
    fn refuses_local_files_other_pages_and_look_alikes() {
        assert!(!allowed("file:///C:/Users/ada/page.html"));
        assert!(!allowed("file:///Users/ada/page.html"));
        assert!(!allowed("https://example.com/"));
        assert!(!allowed("http://evil.test/"));
        assert!(!allowed("http://tauri.localhost.evil.test/"));
        assert!(!allowed("tauri://evil/"));
        assert!(!allowed("data:text/html,<p>x</p>"));
        assert!(!allowed("blob:http://127.0.0.1:5173/abc"));
        assert!(!allowed("javascript:alert(1)"));
        assert!(!allowed("about:srcdoc"));
        assert!(!allowed("https://127.0.0.1:5311/"));
    }

    #[test]
    fn a_different_dev_origin_is_refused_without_a_dev_url() {
        let url = Url::parse("http://localhost:5173/").unwrap();
        assert!(!navigation_allowed(&url, None));
    }
}
