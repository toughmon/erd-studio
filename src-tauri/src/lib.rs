// 문구 매크로(tr!)를 다른 모듈보다 먼저 정의한다
#[macro_use]
pub mod i18n;

pub mod acp;
pub mod commands;
pub mod documents;
pub mod error;
pub mod files;
pub mod model;
pub mod validate;
pub mod window_guard;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(acp::AcpState::default())
        .manage(acp::chat::ChatState::default())
        .manage(documents::DocumentFiles::default())
        .manage(window_guard::UnsavedState::default())
        .on_window_event(window_guard::on_window_event)
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::open_document,
            commands::save_document,
            commands::export_sql,
            commands::export_png,
            commands::pick_import_file,
            commands::acp_status,
            commands::acp_import,
            commands::acp_cancel,
            commands::acp_profiles,
            commands::agent_chat,
            commands::agent_chat_cancel,
            commands::agent_chat_reset,
            i18n::set_locale,
            window_guard::set_unsaved,
            window_guard::set_window_theme,
            window_guard::set_window_fullscreen,
            window_guard::is_window_fullscreen
        ]);

    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(window_guard::macos_menu::build)
        .on_menu_event(window_guard::macos_menu::on_menu_event);

    builder
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_, event| {
            // 가져오기 도중 앱을 닫으면 작업 스레드가 정리할 틈 없이 끝나므로 여기서 에이전트를 끝낸다
            if let tauri::RunEvent::Exit = event {
                acp::rpc::kill_all_agents();
            }
        });
}
