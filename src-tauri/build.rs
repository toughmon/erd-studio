fn main() {
    // CI가 넣는 빌드 커밋이 바뀌면 다시 빌드한다 (상태 표시줄의 버전 표시)
    println!("cargo:rerun-if-env-changed=ERD_STUDIO_COMMIT");
    // 앱 커맨드도 capability로 허용해야만 화면에서 호출할 수 있게 한다.
    // 새 커맨드를 추가하면 여기 목록과 capabilities/main.json에 함께 넣는다.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "app_info",
            "open_document",
            "save_document",
            "export_sql",
            "export_png",
            "pick_import_file",
            "acp_status",
            "acp_import",
            "acp_cancel",
            "acp_profiles",
            "agent_chat",
            "agent_chat_cancel",
            "agent_chat_reset",
            "set_locale",
            "set_unsaved",
            "set_window_theme",
            "set_window_fullscreen",
            "is_window_fullscreen",
        ]),
    ))
    .expect("failed to run tauri-build");
}
