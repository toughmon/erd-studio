pub mod acp;
pub mod commands;
pub mod documents;
pub mod error;
pub mod files;
pub mod model;
pub mod validate;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(acp::AcpState::default())
        .manage(documents::DocumentFiles::default())
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::open_document,
            commands::save_document,
            commands::pick_import_file,
            commands::acp_status,
            commands::acp_import,
            commands::acp_cancel
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
