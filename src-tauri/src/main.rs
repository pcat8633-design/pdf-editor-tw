// Windows 正式版不開主控台視窗
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    pdf_editor_tw_lib::run();
}
