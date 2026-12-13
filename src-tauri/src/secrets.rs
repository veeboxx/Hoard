//! The macOS Keychain, through the keyring crate. Values never travel back to the web view.

const SERVICE: &str = "local.clack.dashboard";
const ALLOWED: [&str; 6] = [
    "anthropic_api_key", "openai_api_key", "plaid_client_id", "plaid_secret", "plaid_secret_sandbox", "plaid_secret_production",
];

fn entry(name: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, name).map_err(|e| e.to_string())
}

/// Read a secret on the Rust side only.
pub fn get(name: &str) -> Option<String> {
    entry(name).ok()?.get_password().ok().filter(|s| !s.is_empty())
}

/// Read a secret another of Daisy's apps saved (Hoard's leftover Plaid link). macOS may ask once before allowing it.
pub fn get_from(service: &str, name: &str) -> Option<String> {
    keyring::Entry::new(service, name).ok()?.get_password().ok().filter(|s| !s.is_empty())
}

pub fn remove_from(service: &str, name: &str) {
    if let Ok(e) = keyring::Entry::new(service, name) {
        let _ = e.delete_credential();
    }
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
pub async fn secret_set(name: String, value: String) -> Result<(), String> {
    check(&name)?;
    let value = value.trim();
    if value.is_empty() {
        return Err("Nothing to save.".into());
    }
    put(&name, value).map_err(|e| format!("The Mac Keychain refused to save it: {e}"))?;
    // Read it back, so the window only says saved when Clack can really use it.
    match entry(&name)?.get_password() {
        Ok(v) if v == value => Ok(()),
        Ok(_) => Err("The Keychain kept an older value. Try Remove, then Save again.".into()),
        Err(e) => Err(format!("Saved, but the Keychain won't let StashMe read it back: {e}. If a Keychain window asked, choose Always Allow.")),
    }
}

#[tauri::command]
pub async fn secret_has(name: String) -> Result<bool, String> {
    check(&name)?;
    Ok(get(&name).is_some())
}

#[tauri::command]
pub async fn secret_delete(name: String) -> Result<(), String> {
    check(&name)?;
    remove(&name);
    Ok(())
}
