//! 繁中 PDF 編輯器 v10 Tauri 後端：Rust commands + dialog/opener plugin。
//! 介面為既有 HTML/CSS/JS（src/renderer/，組裝到 dist-tauri/），
//! 前端 bridge.js 把 window.api 對映到 invoke，操作方式與 Electron 版相同。

mod commands;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::rust_engine,
            commands::llm_chat,
            commands::llm_test,
            commands::read_file_base64,
            commands::write_file_base64,
            commands::save_overwrite,
            commands::store_get,
            commands::store_set,
            commands::app_version,
            commands::read_asset_base64,
            commands::http_get_json,
            commands::tsa_request,
            commands::pending_open,
            commands::print_pdf,
            commands::email_document,
            commands::open_app_folder,
            commands::hf_search,
            commands::hf_files,
            commands::model_download,
            commands::model_cancel,
            commands::model_list,
            commands::model_start,
            commands::model_stop,
            commands::model_status,
        ])
        .run(tauri::generate_context!())
        .expect("Tauri 應用程式啟動失敗");
}
