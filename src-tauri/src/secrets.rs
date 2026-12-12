//! The macOS Keychain, through the keyring crate. Values never travel back to the web view.

const SERVICE: &str = "local.clack.dashboard";
const ALLOWED: [&str; 4] = ["anthropic_api_key", "openai_api_key", "plaid_client_id", "plaid_secret"];

fn entry(name: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, name).map_err(|e| e.to_string())
}

/// Read a secret on the Rust side only.
pub fn get(name: &str) -> Option<String> {
    entry(name).ok()?.get_password().ok().filter(|s| !s.is_empty())
}

pub fn put(name: &str, value: &str) -> Result<(), String> {
    entry(name)?.set_password(value).map_err(|e| e.to_string())
}

pub fn remove(name: &str) {
    if let Ok(e) = entry(name) {
        let _ = e.delete_credential();
    }
}

fn check(name: &str) -> Result<(), String> {
    if ALLOWED.contains(&name) { Ok(()) } else { Err("Unknown setting".into()) }
}

#[tauri::command]
pub fn secret_set(name: String, value: String) -> Result<(), String> {
    check(&name)?;
    put(&name, value.trim())
}

#[tauri::command]
pub fn secret_has(name: String) -> Result<bool, String> {
    check(&name)?;
    Ok(get(&name).is_some())
}

#[tauri::command]
pub fn secret_delete(name: String) -> Result<(), String> {
    check(&name)?;
    remove(&name);
    Ok(())
}
