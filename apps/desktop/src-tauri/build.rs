fn main() {
    // `generate_context!` needs the frontend dist folder to exist, even for `cargo check` before
    // the UI has been built once (fresh clones, CI). An empty folder is enough.
    let dist = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist");
    if let Err(error) = std::fs::create_dir_all(&dist) {
        println!("cargo:warning=could not create {}: {error}", dist.display());
    }
    tauri_build::build();
}
