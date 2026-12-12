//! Hoard, Mac side: menus, the Keychain, the chat model call and Plaid.
//! Secrets never go to the web view or the database: the Keychain holds API keys and Plaid access tokens.

mod ai;
mod phone;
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

/// Receipts dictated through the Siri Shortcut wait here as small Markdown notes until the app imports them.
fn receipts_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?.join("receipts");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// A plain file name: no folders, no hidden files, and only the given extensions.
pub(crate) fn plain_name(name: &str, exts: &[&str]) -> bool {
    let lower = name.to_lowercase();
    !name.is_empty()
        && name.len() <= 200
        && !name.starts_with('.')
        && !name.contains(['/', '\\', ':', '\0'])
        && !name.contains("..")
        && exts.iter().any(|e| lower.ends_with(e))
}

const RECEIPT_MAX: u64 = 64 * 1024;

#[derive(serde::Serialize)]
struct ReceiptFile {
    name: String,
    text: String,
}

#[tauri::command]
fn receipts_inbox(app: tauri::AppHandle) -> Result<Vec<ReceiptFile>, String> {
    let dir = receipts_dir(&app)?;
    let mut out = Vec::new();
    for entry in std::fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() || meta.len() > RECEIPT_MAX || !plain_name(&name, &[".md", ".txt"]) {
            continue;
        }
        if let Ok(text) = std::fs::read_to_string(entry.path()) {
            out.push(ReceiptFile { name, text });
        }
        if out.len() >= 50 {
            break;
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

/// Moves an imported (or dismissed) receipt note to receipts/imported, so it isn't offered again.
#[tauri::command]
fn receipt_done(app: tauri::AppHandle, name: String) -> Result<(), String> {
    if !plain_name(&name, &[".md", ".txt"]) {
        return Err("Not a receipt note.".into());
    }
    let dir = receipts_dir(&app)?;
    let done = dir.join("imported");
    std::fs::create_dir_all(&done).map_err(|e| e.to_string())?;
    std::fs::rename(dir.join(&name), done.join(&name)).map_err(|e| e.to_string())
}

#[tauri::command]
fn receipts_folder(app: tauri::AppHandle) -> Result<String, String> {
    Ok(receipts_dir(&app)?.to_string_lossy().into_owned())
}

/// Reads a receipt note the person picked in the open dialog.
#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    let lower = path.to_lowercase();
    if !(lower.ends_with(".md") || lower.ends_with(".txt")) {
        return Err("Receipts are read from .md or .txt notes.".into());
    }
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > RECEIPT_MAX {
        return Err("That note is too big to be a receipt.".into());
    }
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[derive(serde::Deserialize)]
struct NoteFile {
    name: String,
    contents: String,
}

/// Writes the Obsidian export into the folder the person picked. Only .md files, straight into that folder.
#[tauri::command]
fn write_markdown_files(dir: String, files: Vec<NoteFile>) -> Result<usize, String> {
    let base = std::path::Path::new(&dir);
    if !base.is_dir() {
        return Err("That folder doesn't exist.".into());
    }
    if files.len() > 1000 {
        return Err("Too many notes in one export.".into());
    }
    for f in &files {
        if !plain_name(&f.name, &[".md"]) {
            return Err(format!("Skipped an odd file name: {}", f.name));
        }
    }
    for f in &files {
        std::fs::write(base.join(&f.name), &f.contents).map_err(|e| e.to_string())?;
    }
    Ok(files.len())
}

/// The report page waiting to be printed. Served only to Hoard's own print window, from memory.
#[derive(Default)]
struct PrintPage(std::sync::Mutex<String>);

/// Opens a report in its own window and shows the Mac print sheet, where PDF > Save as PDF writes the file.
/// The page comes from memory through the hoardprint: scheme, so nothing is written to disk or sent anywhere.
#[tauri::command]
fn print_report(app: tauri::AppHandle, html: String, title: String) -> Result<(), String> {
    use tauri::webview::PageLoadEvent;
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    *app.state::<PrintPage>().0.lock().map_err(|e| e.to_string())? = html;
    if let Some(old) = app.get_webview_window("print") {
        let _ = old.destroy();
    }
    let url = "hoardprint://localhost/report.html".parse::<tauri::Url>().map_err(|e| e.to_string())?;
    WebviewWindowBuilder::new(&app, "print", WebviewUrl::CustomProtocol(url))
        .title(&title)
        .inner_size(860.0, 1000.0)
        .on_page_load(|w, payload| {
            if payload.event() == PageLoadEvent::Finished {
                let _ = w.print();
            }
        })
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Today's spending room in the Mac menu bar. A None title takes the item away.
#[tauri::command]
fn set_menu_bar_room(app: tauri::AppHandle, title: Option<String>, tooltip: Option<String>) -> Result<(), String> {
    use tauri::tray::TrayIconBuilder;
    const ID: &str = "room";
    let Some(title) = title else {
        let _ = app.remove_tray_by_id(ID);
        return Ok(());
    };
    if let Some(tray) = app.tray_by_id(ID) {
        tray.set_title(Some(title.as_str())).map_err(|e| e.to_string())?;
        tray.set_tooltip(tooltip.as_deref()).map_err(|e| e.to_string())?;
        return Ok(());
    }
    let open = MenuItemBuilder::with_id("tray_open", "Open Hoard").build(&app).map_err(|e| e.to_string())?;
    let quit = MenuItemBuilder::with_id("tray_quit", "Quit Hoard").build(&app).map_err(|e| e.to_string())?;
    let menu = MenuBuilder::new(&app).item(&open).separator().item(&quit).build().map_err(|e| e.to_string())?;
    let mut b = TrayIconBuilder::with_id(ID).title(&title).menu(&menu).on_menu_event(|app, event| match event.id().as_ref() {
        "tray_open" => {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }
        "tray_quit" => app.exit(0),
        _ => {}
    });
    if let Some(t) = tooltip {
        b = b.tooltip(t);
    }
    b.build(&app).map_err(|e| e.to_string())?;
    Ok(())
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
        .item(&item("import_receipt", "Import Receipt…", Some("Cmd+Shift+R"))?)
        .item(&item("export_markdown", "Export to Obsidian…", Some("Cmd+Shift+E"))?)
        .item(&item("export_pdf", "Export as PDF…", Some("Cmd+P"))?)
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
    }, Migration {
        version: 2,
        description: "add month close-outs",
        sql: include_str!("../migrations/002_month_closes.sql"),
        kind: MigrationKind::Up,
    }];
    tauri::Builder::default()
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(&format!("sqlite:{DB_FILE}"), migrations)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .manage(PrintPage::default())
        .register_uri_scheme_protocol("hoardprint", |ctx, _request| {
            let html = ctx.app_handle().state::<PrintPage>().0.lock().map(|h| h.clone()).unwrap_or_default();
            tauri::http::Response::builder()
                .header("Content-Type", "text/html; charset=utf-8")
                // The page is plain HTML and CSS: no scripts, no outside requests.
                .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:")
                .body(html.into_bytes())
                .unwrap()
        })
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
            receipts_inbox,
            receipt_done,
            receipts_folder,
            read_text_file,
            write_markdown_files,
            set_menu_bar_room,
            print_report,
            phone::phone_default_folder,
            phone::phone_inbox,
            phone::phone_done,
            secrets::secret_set,
            secrets::secret_has,
            secrets::secret_delete,
            ai::ai_chat,
            plaid::plaid_link_token,
            plaid::plaid_hosted_link,
            plaid::plaid_hosted_status,
            plaid::plaid_exchange,
            plaid::plaid_accounts,
            plaid::plaid_sync,
            plaid::plaid_commit,
            plaid::plaid_reset_cursor,
            plaid::plaid_unlink,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Hoard");
}
