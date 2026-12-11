//! Hoard, Mac side: menus, the Keychain, the chat model call and Plaid.
//! Secrets never go to the web view or the database: the Keychain holds API keys and Plaid access tokens.

mod ai;
mod plaid;
mod secrets;

use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::{Emitter, Manager};
use tauri_plugin_sql::{Migration, MigrationKind};

pub const DB_FILE: &str = "hoard.db";

#[tauri::command]
fn db_path(app: tauri::AppHandle) -> Result<String, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join(DB_FILE).to_string_lossy().into_owned())
}

#[tauri::command]
fn mcp_server_path(app: tauri::AppHandle) -> Result<String, String> {
    let p = app
        .path()
        .resolve("resources/hoard-mcp.mjs", tauri::path::BaseDirectory::Resource)
        .map_err(|e| e.to_string())?;
    Ok(p.to_string_lossy().into_owned())
}

/// Writes an export the person chose a place for in the save dialog. Only backups and spreadsheets.
#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    let lower = path.to_lowercase();
    if !(lower.ends_with(".json") || lower.ends_with(".csv")) {
        return Err("Exports are saved as .json or .csv files.".into());
    }
    std::fs::write(&path, contents).map_err(|e| e.to_string())
}

fn menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    let item = |id: &str, label: &str, accel: Option<&str>| {
        let b = MenuItemBuilder::with_id(id, label);
        match accel {
            Some(a) => b.accelerator(a).build(app),
            None => b.build(app),
        }
    };
    let app_menu = SubmenuBuilder::new(app, "Hoard")
        .item(&PredefinedMenuItem::about(app, Some("About Hoard"), None)?)
        .separator()
        .item(&item("settings", "Settings…", Some("Cmd+,"))?)
        .separator()
        .item(&PredefinedMenuItem::services(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::hide(app, None)?)
        .item(&PredefinedMenuItem::hide_others(app, None)?)
        .item(&PredefinedMenuItem::show_all(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::quit(app, None)?)
        .build()?;
    let file = SubmenuBuilder::new(app, "File")
        .item(&item("new_tx", "New Transaction", Some("Cmd+N"))?)
        .item(&item("checkin", "Balance Check-In…", Some("Cmd+Shift+K"))?)
        .separator()
        .item(&item("import", "Import Bank CSV…", Some("Cmd+Shift+I"))?)
        .item(&item("sync", "Refresh Banks", Some("Cmd+R"))?)
        .separator()
        .item(&PredefinedMenuItem::close_window(app, None)?)
        .build()?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .item(&PredefinedMenuItem::undo(app, None)?)
        .item(&PredefinedMenuItem::redo(app, None)?)
        .item(&item("undo", "Undo Last Budget Change", Some("Cmd+Alt+Z"))?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .build()?;
    let views = [
        ("today", "Today"), ("inbox", "To Sort"), ("transactions", "Transactions"), ("accounts", "Accounts"),
        ("budget", "Budget & Bills"), ("insights", "Insights"), ("chat", "Ask Your Budget"),
    ];
    let mut view = SubmenuBuilder::new(app, "View");
    for (i, (id, label)) in views.iter().enumerate() {
        view = view.item(&item(&format!("view_{id}"), label, Some(&format!("Cmd+{}", i + 1)))?);
    }
    let mut right = SubmenuBuilder::new(app, "Second Panel Shows");
    for (id, label) in views.iter() {
        right = right.item(&item(&format!("right_{id}"), label, None)?);
    }
    let view = view
        .separator()
        .item(&item("toggle_split", "Show or Hide Second Panel", Some("Cmd+\\"))?)
        .item(&right.build()?)
        .separator()
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .build()?;
    let window = SubmenuBuilder::new(app, "Window")
        .item(&PredefinedMenuItem::minimize(app, None)?)
        .item(&PredefinedMenuItem::maximize(app, Some("Zoom"))?)
        .build()?;
    MenuBuilder::new(app).items(&[&app_menu, &file, &edit, &view, &window]).build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let migrations = vec![Migration {
        version: 1,
        description: "create the budget tables",
        sql: include_str!("../migrations/001_init.sql"),
        kind: MigrationKind::Up,
    }];
    tauri::Builder::default()
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(&format!("sqlite:{DB_FILE}"), migrations)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let m = menu(app.handle())?;
            app.set_menu(m)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            let _ = app.emit("menu", event.id().0.clone());
        })
        .invoke_handler(tauri::generate_handler![
            db_path,
            mcp_server_path,
            write_text_file,
            secrets::secret_set,
            secrets::secret_has,
            secrets::secret_delete,
            ai::ai_chat,
            plaid::plaid_link_token,
            plaid::plaid_exchange,
            plaid::plaid_accounts,
            plaid::plaid_sync,
            plaid::plaid_unlink,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Hoard");
}
