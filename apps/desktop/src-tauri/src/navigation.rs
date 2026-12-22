//! Which addresses the app's webviews may load. The only thing refused is a `file:` address: a
//! file dropped on the window would otherwise open in it and show a local page inside the shell.
//!
//! This is a deny-list, not an allowlist of the app's own addresses, on purpose. Tauri 2.12 gives
//! a plugin's navigation hook no main-frame information, and wry runs it for every navigation
//! of a webview on macOS (frames, `srcdoc`, `data:` and `blob:` frames and redirects included),
//! so an allowlist would also break a proof that embeds a map or a video. The main window cannot
//! be taken elsewhere by the sandboxed proof (its frames lack `allow-top-navigation`) and it
//! renders no agent-written links: a link in an agent reply is text with the link role and no address, which
//! hands its https target to the system browser, so no click or context menu can navigate the
//! window to it; a top-level `data:` or `javascript:` navigation is already refused by the
//! browser engines.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Runtime, Url};

/// False for a `file:` address (any letter case), true for everything else.
pub fn navigation_allowed(url: &Url) -> bool {
    !url.scheme().eq_ignore_ascii_case("file")
}

/// Refuses every `file:` navigation, for every webview of the app.
pub fn guard<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("frisket-navigation")
        .on_navigation(|_webview, url| {
            let allowed = navigation_allowed(url);
            if !allowed {
                tracing::warn!(target: "frisket", %url, "refused a navigation to a local file");
            }
            allowed
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn allowed(url: &str) -> bool {
        navigation_allowed(&Url::parse(url).unwrap())
    }

    #[test]
    fn refuses_local_files_in_any_form() {
        assert!(!allowed("file:///Users/ada/page.html"));
        assert!(!allowed("file:///C:/Users/ada/page.html"));
        assert!(!allowed("FILE:///C:/Users/ada/page.html"));
        assert!(!allowed("File://server/share/page.html"));
    }

    #[test]
    fn allows_the_app_and_everything_a_proof_can_embed() {
        assert!(allowed("tauri://localhost/index.html"));
        assert!(allowed("http://tauri.localhost/projects/a/design"));
        assert!(allowed("http://127.0.0.1:5311/"));
        assert!(allowed("https://www.youtube.com/embed/abc"));
        assert!(allowed("https://www.google.com/maps/embed?pb=1"));
        assert!(allowed("about:blank"));
        assert!(allowed("about:srcdoc"));
        assert!(allowed("data:text/html,<p>x</p>"));
        assert!(allowed("blob:http://127.0.0.1:5311/abc"));
    }
}
