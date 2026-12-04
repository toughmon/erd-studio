//! 저장하지 않은 변경이 있을 때 창 닫기·앱 종료를 한 번 묻는다.
//!
//! 화면에 창·이벤트 권한을 주지 않으려고, 화면은 "저장 안 된 변경 있음"만 알려 주고
//! 확인 대화상자와 창 닫기는 Rust가 맡는다.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{Manager, Runtime, Theme, Window, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

use crate::i18n::pick;

#[derive(Default)]
pub struct UnsavedState {
    unsaved: AtomicBool,
    /// 확인 창이 이미 떠 있으면 또 띄우지 않는다
    asking: AtomicBool,
}

impl UnsavedState {
    pub fn set(&self, unsaved: bool) {
        self.unsaved.store(unsaved, Ordering::SeqCst);
    }

    pub fn is_unsaved(&self) -> bool {
        self.unsaved.load(Ordering::SeqCst)
    }
}

/// 화면이 저장 안 된 변경 여부를 알린다 (편집·저장·새 문서 때마다)
#[tauri::command]
pub fn set_unsaved(state: tauri::State<'_, UnsavedState>, unsaved: bool) {
    state.set(unsaved);
}

/// 창 테마(제목 표시줄 등)를 화면 테마에 맞춘다. `None`이면 OS 설정을 따른다.
/// 받은 값은 "light"·"dark"만 쓴다
#[tauri::command]
pub fn set_window_theme<R: Runtime>(window: Window<R>, theme: Option<String>) {
    let theme = match theme.as_deref() {
        Some("light") => Some(Theme::Light),
        Some("dark") => Some(Theme::Dark),
        _ => None,
    };
    let _ = window.set_theme(theme);
}

/// 전체화면 보기: 창을 OS 전체화면으로 바꾸거나 되돌린다
#[tauri::command]
pub fn set_window_fullscreen<R: Runtime>(window: Window<R>, fullscreen: bool) {
    let _ = window.set_fullscreen(fullscreen);
}

/// 창이 지금 OS 전체화면인지. macOS에서 Esc·초록 버튼으로 OS가 직접 전체화면을 풀면
/// 화면(WebView)은 키를 받지 못하므로, 창 크기가 바뀔 때 화면이 이것으로 확인한다
#[tauri::command]
pub fn is_window_fullscreen<R: Runtime>(window: Window<R>) -> bool {
    window.is_fullscreen().unwrap_or(false)
}

/// `Builder::on_window_event`에 넘긴다
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    let state = window.state::<UnsavedState>();
    if !state.is_unsaved() {
        return;
    }
    api.prevent_close();
    if state.asking.swap(true, Ordering::SeqCst) {
        return;
    }

    let target = window.clone();
    window
        .dialog()
        .message(pick(
            "닫으면 지금 문서의 변경 내용은 사라집니다.\n저장하려면 취소한 뒤 저장하세요.",
            "If you close now, the changes in this document will be lost.\nTo keep them, cancel and save first.",
        ))
        .title(pick(
            "저장하지 않은 변경 사항이 있습니다",
            "You have unsaved changes",
        ))
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            pick("저장하지 않고 닫기", "Close without saving").into(),
            pick("취소", "Cancel").into(),
        ))
        .parent(window)
        .show(move |close| {
            let state = target.state::<UnsavedState>();
            state.asking.store(false, Ordering::SeqCst);
            if close {
                // destroy는 CloseRequested를 다시 보내지 않는다
                let _ = target.destroy();
            }
        });
}

/// macOS 기본 메뉴의 "종료"(⌘Q)는 창 닫기 이벤트 없이 앱을 끝내므로,
/// 같은 자리에 창 닫기를 요청하는 항목을 넣는다.
#[cfg(target_os = "macos")]
pub mod macos_menu {
    use tauri::menu::{Menu, MenuEvent, MenuItem, MenuItemKind};
    use tauri::{AppHandle, Manager, Runtime};

    const QUIT_ID: &str = "app-quit";

    pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
        let menu = Menu::default(app)?;
        // 첫 번째 하위 메뉴가 앱 이름 메뉴이고, 마지막 항목이 기본 "종료"다
        if let Some(MenuItemKind::Submenu(app_menu)) = menu.items()?.into_iter().next() {
            let items = app_menu.items()?;
            if let Some(MenuItemKind::Predefined(last)) = items.last() {
                app_menu.remove(last)?;
                let name = &app.package_info().name;
                let quit = MenuItem::with_id(
                    app,
                    QUIT_ID,
                    tr!("{name} 종료", "Quit {name}"),
                    true,
                    Some("CmdOrCtrl+Q"),
                )?;
                app_menu.append(&quit)?;
            }
        }
        Ok(menu)
    }

    pub fn on_menu_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
        if event.id() == QUIT_ID {
            match app.get_webview_window("main") {
                Some(window) => {
                    let _ = window.close();
                }
                None => app.exit(0),
            }
        }
    }
}
