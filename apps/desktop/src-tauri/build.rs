fn main() {
    // `generate_context!` needs the frontend dist folder to exist, even for `cargo check` before
    // the UI has been built once (fresh clones, CI). An empty folder is enough.
    let dist = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist");
    if let Err(error) = std::fs::create_dir_all(&dist) {
        println!("cargo:warning=could not create {}: {error}", dist.display());
    }
    require_sidecar_in_release();
    // Declaring the app's own commands turns them into permissions (`allow-sidecar-request`,
    // `allow-pick-claude-cli` and so on): a window can call them only when its capability grants
    // them.
    let manifest = tauri_build::AppManifest::new().commands(&[
        "sidecar_request",
        "sidecar_status",
        "pick_project_location",
        "pick_projects_folder",
        "pick_claude_cli",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("failed to run the Tauri build script");
}

/// A release build must bundle the compiled sidecar. `tauri.conf.json` leaves `externalBin` out
/// so `cargo check` and `tauri dev` work without a compiled sidecar; the release config adds it,
/// and the Tauri CLI hands that merge to this script in `TAURI_CONFIG`. A plain `tauri build` or
/// `cargo build --release` without it would produce an app that cannot start its sidecar, so it
/// stops here instead. `FRISKET_ALLOW_UNBUNDLED=1` lets release-mode tests compile.
fn require_sidecar_in_release() {
    println!("cargo:rerun-if-env-changed=TAURI_CONFIG");
    println!("cargo:rerun-if-env-changed=FRISKET_ALLOW_UNBUNDLED");
    let release = std::env::var("PROFILE").is_ok_and(|profile| profile == "release");
    let bundles_sidecar = std::env::var("TAURI_CONFIG")
        .is_ok_and(|config| config.contains("externalBin") && config.contains("frisket-sidecar"));
    let allowed = std::env::var("FRISKET_ALLOW_UNBUNDLED").is_ok_and(|value| value == "1");
    if release && !bundles_sidecar && !allowed {
        panic!(
            "release builds must bundle the sidecar: run `pnpm --filter @frisket/desktop build:app` \
             (tauri build --config src-tauri/tauri.release.conf.json)"
        );
    }
}
