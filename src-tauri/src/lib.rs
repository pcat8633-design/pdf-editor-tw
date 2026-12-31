//! 繁中 PDF 編輯器 v10 Tauri 後端：Rust commands + dialog/opener plugin。
//! 介面為既有 HTML/CSS/JS（src/renderer/，組裝到 dist-tauri/），
//! 前端 bridge.js 把 window.api 對映到 invoke，操作方式與 Electron 版相同。

mod commands;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // Windows 工作列/標題列圖示：明確設定視窗圖示並確保顯示在工作列，
            // 不只靠 exe 資源自動載入（載入失敗時會退回通用視窗圖示）。
            use tauri::Manager;
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_skip_taskbar(false);
                if let Ok(icon) =
                    tauri::image::Image::from_bytes(include_bytes!("../icons/icon.png"))
                {
                    let _ = window.set_icon(icon);
                }
            }
            // 軟體一開就背景偵測 AI 環境參數，不等打開模型管理才偵測
            commands::start_startup_detection(app.handle());
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::rust_engine,
            commands::llm_chat,
            commands::llm_chat_cancel,
            commands::llm_test,
            commands::read_file_base64,
            commands::write_file_base64,
            commands::write_file_base64_no_overwrite,
            commands::save_overwrite,
            commands::store_get,
            commands::store_set,
            commands::app_version,
            commands::read_asset_base64,
            commands::http_get_json,
            commands::tsa_request,
            commands::office_to_pdf,
            commands::cad_status,
            commands::dwg_to_pdf,
            commands::dxf_to_dwg,
            commands::web_to_pdf,
            commands::ocr_status,
            commands::ocr_recognize_cli,
            commands::verify_signatures,
            commands::scanner_list,
            commands::scanner_scan,
            commands::list_dir,
            commands::pending_open,
            commands::print_pdf,
            commands::print_images,
            commands::list_printers,
            commands::web_search,
            commands::google_translate,
            commands::email_document,
            commands::open_app_folder,
            commands::open_folder,
            commands::hf_search,
            commands::hf_files,
            commands::model_download,
            commands::model_cancel,
            commands::model_list,
            commands::model_start,
            commands::model_stop,
            commands::model_delete,
            commands::model_status,
            commands::model_aux_compat,
            commands::model_runtime_install,
            commands::clipboard_write_image_rgba,
            commands::clipboard_read_native,
            commands::clipboard_write_text_native,
        ])
        .build(tauri::generate_context!())
        .expect("Tauri 應用程式啟動失敗")
        .run(|_app, event| {
            // v12：結束時停止內建 llama-server 子程序，避免變孤兒
            if matches!(event, tauri::RunEvent::Exit) {
                pdf_editor_core_lib::models::stop_inference();
            }
        });
}
