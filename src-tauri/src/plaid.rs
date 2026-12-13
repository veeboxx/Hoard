//! Plaid: Link tokens, the token exchange, balances and /transactions/sync.
//! Access tokens live in the Keychain. A small file beside the database keeps each item's sync cursor (not a secret).

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::Manager;

#[derive(Serialize, Deserialize, Clone)]
struct Item {
    item_id: String,
    env: String,
    institution: Option<String>,
    cursor: Option<String>,
}

#[derive(Serialize)]
pub struct Account {
    account_id: String,
    item_id: String,
    institution: Option<String>,
    name: String,
    mask: Option<String>,
    subtype: Option<String>,
    current: Option<f64>,
    available: Option<f64>,
}

#[derive(Serialize)]
pub struct Txn {
    transaction_id: String,
    account_id: String,
    date: String,
    name: String,
    amount: f64,
    pending: bool,
    pending_transaction_id: Option<String>,
    category: Option<String>,
}

#[derive(Serialize, Default)]
pub struct Sync {
    added: Vec<Txn>,
    modified: Vec<Txn>,
    removed: Vec<String>,
    /// Where each item's sync got to. Saved by plaid_commit only after the app has stored these transactions,
    /// so a failed save fetches the same batch again next time instead of losing it.
    cursors: Vec<Cursor>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Cursor {
    item_id: String,
    cursor: Option<String>,
}

fn host(env: &str) -> Result<&'static str, String> {
    match env {
        "sandbox" => Ok("https://sandbox.plaid.com"),
        "production" => Ok("https://production.plaid.com"),
        _ => Err("Unknown Plaid environment".into()),
    }
}

fn keys(env: &str) -> Result<(String, String), String> {
    let id = crate::secrets::get("plaid_client_id").ok_or("Add your Plaid client ID in Settings › Bank links.")?;
    // Each environment has its own secret; the older shared slot still works as a fallback.
    let slot = if env == "production" { "plaid_secret_production" } else { "plaid_secret_sandbox" };
    let secret = crate::secrets::get(slot)
        .or_else(|| crate::secrets::get("plaid_secret"))
        .ok_or(format!("Add your Plaid {env} secret in Settings › Bank links."))?;
    Ok((id, secret))
}

fn token_key(item_id: &str) -> String {
    format!("plaid_access_{item_id}")
}

fn items_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("plaid-items.json"))
}

fn load_items(app: &tauri::AppHandle) -> Result<Vec<Item>, String> {
    let p = items_path(app)?;
    if !p.exists() {
        return Ok(vec![]);
    }
    let s = std::fs::read_to_string(p).map_err(|e| e.to_string())?;
    Ok(serde_json::from_str(&s).unwrap_or_default())
}

fn save_items(app: &tauri::AppHandle, items: &[Item]) -> Result<(), String> {
    std::fs::write(items_path(app)?, serde_json::to_string_pretty(items).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

async fn call(env: &str, path: &str, body: Value) -> Result<Value, String> {
    let k = keys(env)?;
    call_with(env, path, body, k).await
}

async fn call_with(env: &str, path: &str, mut body: Value, (id, secret): (String, String)) -> Result<Value, String> {
    body["client_id"] = json!(id);
    body["secret"] = json!(secret);
    let res = reqwest::Client::new()
        .post(format!("{}{}", host(env)?, path))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("couldn't reach Plaid ({e})"))?;
    let ok = res.status().is_success();
    let v: Value = res.json().await.map_err(|e| e.to_string())?;
    if ok {
        Ok(v)
    } else {
        let code = v["error_code"].as_str().unwrap_or("");
        let msg = v["display_message"].as_str().or(v["error_message"].as_str()).unwrap_or("Plaid returned an error");
        Err(if code == "ITEM_LOGIN_REQUIRED" { "Your bank needs you to sign in again. Unlink it and link it again in Settings › Bank links.".into() } else { format!("{msg} ({code})") })
    }
}

fn accounts_from(v: &Value, item: &Item) -> Vec<Account> {
    v["accounts"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|x| Account {
                    account_id: x["account_id"].as_str().unwrap_or_default().into(),
                    item_id: item.item_id.clone(),
                    institution: item.institution.clone(),
                    name: x["name"].as_str().unwrap_or("Account").into(),
                    mask: x["mask"].as_str().map(Into::into),
                    subtype: x["subtype"].as_str().map(Into::into),
                    current: x.pointer("/balances/current").and_then(Value::as_f64),
                    available: x.pointer("/balances/available").and_then(Value::as_f64),
                })
                .collect()
        })
        .unwrap_or_default()
}

fn txn(x: &Value) -> Txn {
    Txn {
        transaction_id: x["transaction_id"].as_str().unwrap_or_default().into(),
        account_id: x["account_id"].as_str().unwrap_or_default().into(),
        date: x["date"].as_str().unwrap_or_default().into(),
        name: x["merchant_name"].as_str().or(x["name"].as_str()).unwrap_or("Bank charge").into(),
        amount: x["amount"].as_f64().unwrap_or(0.0),
        pending: x["pending"].as_bool().unwrap_or(false),
        pending_transaction_id: x["pending_transaction_id"].as_str().map(Into::into),
        category: x.pointer("/personal_finance_category/primary").and_then(Value::as_str).map(Into::into),
    }
}

#[tauri::command]
pub async fn plaid_link_token(env: String) -> Result<String, String> {
    let v = call(&env, "/link/token/create", json!({
        "client_name": "Hoard",
        "user": { "client_user_id": "hoard-local" },
        "products": ["transactions"],
        "transactions": { "days_requested": 90 },
        "country_codes": ["US"],
        "language": "en"
    }))
    .await?;
    v["link_token"].as_str().map(Into::into).ok_or("Plaid didn't send a link token".into())
}

/// Hosted Link: Plaid's own page, opened in the default browser. Banks that sign you in on their own
/// website (OAuth, like Gesa or Chase) can't open from inside the app's web view, but they work in a real
/// browser. The app then asks Plaid for the result with /link/token/get, so no redirect has to be set up.
#[derive(Serialize)]
pub struct HostedLink {
    link_token: String,
    url: String,
}

#[tauri::command]
pub async fn plaid_hosted_link(env: String) -> Result<HostedLink, String> {
    let v = call(&env, "/link/token/create", json!({
        "client_name": "Hoard",
        "user": { "client_user_id": "hoard-local" },
        "products": ["transactions"],
        "transactions": { "days_requested": 90 },
        "country_codes": ["US"],
        "language": "en",
        "hosted_link": { "url_lifetime_seconds": 1800 }
    }))
    .await?;
    let link_token = v["link_token"].as_str().ok_or("Plaid didn't send a link token")?.to_string();
    let url = v["hosted_link_url"].as_str().ok_or("Plaid didn't send a Hosted Link address")?.to_string();
    if !url.starts_with("https://") {
        return Err("Plaid sent an address that isn't https".into());
    }
    open_in_browser(&url)?;
    Ok(HostedLink { link_token, url })
}

fn open_in_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let mut cmd = std::process::Command::new("open");
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = std::process::Command::new("rundll32");
        c.arg("url.dll,FileProtocolHandler");
        c
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let mut cmd = std::process::Command::new("xdg-open");
    cmd.arg(url).spawn().map(|_| ()).map_err(|e| format!("couldn't open the browser ({e})"))
}

#[derive(Serialize)]
pub struct HostedResult {
    /// "waiting", "done" or "exited"
    state: String,
    public_tokens: Vec<String>,
    institution: Option<String>,
}

#[tauri::command]
pub async fn plaid_hosted_status(env: String, link_token: String) -> Result<HostedResult, String> {
    let v = call(&env, "/link/token/get", json!({ "link_token": link_token })).await?;
    let sessions = v["link_sessions"].as_array().cloned().unwrap_or_default();
    let mut tokens = Vec::new();
    let mut institution = None;
    // Exited only once every session has ended without a bank, since a session can be restarted on the same page.
    let exited = !sessions.is_empty() && sessions.iter().all(|s| s["finished_at"].is_string());
    for s in &sessions {
        if let Some(adds) = s.pointer("/results/item_add_results").and_then(Value::as_array) {
            for a in adds {
                if let Some(t) = a["public_token"].as_str() {
                    tokens.push(t.to_string());
                    if institution.is_none() {
                        institution = a.pointer("/institution/name").and_then(Value::as_str).map(Into::into);
                    }
                }
            }
        }
        if tokens.is_empty() {
            if let Some(t) = s.pointer("/on_success/public_token").and_then(Value::as_str) {
                tokens.push(t.to_string());
                institution = s.pointer("/on_success/metadata/institution/name").and_then(Value::as_str).map(Into::into);
            }
        }
    }
    let state = if !tokens.is_empty() { "done" } else if exited { "exited" } else { "waiting" };
    Ok(HostedResult { state: state.into(), public_tokens: tokens, institution })
}

#[tauri::command]
pub async fn plaid_exchange(app: tauri::AppHandle, env: String, public_token: String, institution: Option<String>) -> Result<Vec<Account>, String> {
    let v = call(&env, "/item/public_token/exchange", json!({ "public_token": public_token })).await?;
    let token = v["access_token"].as_str().ok_or("Plaid didn't send an access token")?.to_string();
    let item_id = v["item_id"].as_str().ok_or("Plaid didn't send an item id")?.to_string();
    crate::secrets::put(&token_key(&item_id), &token)?;
    let item = Item { item_id: item_id.clone(), env: env.clone(), institution, cursor: None };
    let mut items = load_items(&app)?;
    items.retain(|i| i.item_id != item_id);
    items.push(item.clone());
    save_items(&app, &items)?;
    let a = call(&env, "/accounts/get", json!({ "access_token": token })).await?;
    Ok(accounts_from(&a, &item))
}

/// Balances for every linked item. /accounts/get returns the balance Plaid last fetched, which refreshes
/// alongside transactions and carries no extra per-call fee.
#[tauri::command]
pub async fn plaid_accounts(app: tauri::AppHandle, env: String) -> Result<Vec<Account>, String> {
    let mut out = vec![];
    for item in load_items(&app)?.into_iter().filter(|i| i.env == env) {
        let Some(token) = crate::secrets::get(&token_key(&item.item_id)) else { continue };
        let a = call(&env, "/accounts/get", json!({ "access_token": token })).await?;
        out.extend(accounts_from(&a, &item));
    }
    Ok(out)
}

#[tauri::command]
pub async fn plaid_sync(app: tauri::AppHandle, env: String) -> Result<Sync, String> {
    let mut items = load_items(&app)?;
    let mut out = Sync::default();
    for item in items.iter_mut().filter(|i| i.env == env) {
        let Some(token) = crate::secrets::get(&token_key(&item.item_id)) else { continue };
        // Page through until has_more is false. If the data changes mid-way, Plaid asks to restart from the saved cursor.
        let mut attempts = 0;
        'restart: loop {
            attempts += 1;
            let mut cursor = item.cursor.clone();
            let mut batch = Sync::default();
            loop {
                let mut body = json!({ "access_token": token, "count": 250 });
                if let Some(c) = &cursor {
                    body["cursor"] = json!(c);
                }
                let v = match call(&env, "/transactions/sync", body).await {
                    Ok(v) => v,
                    Err(e) if e.contains("TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION") && attempts < 3 => continue 'restart,
                    Err(e) => return Err(e),
                };
                for x in v["added"].as_array().into_iter().flatten() { batch.added.push(txn(x)); }
                for x in v["modified"].as_array().into_iter().flatten() { batch.modified.push(txn(x)); }
                for x in v["removed"].as_array().into_iter().flatten() {
                    if let Some(id) = x["transaction_id"].as_str() { batch.removed.push(id.into()); }
                }
                cursor = v["next_cursor"].as_str().map(Into::into);
                if !v["has_more"].as_bool().unwrap_or(false) {
                    break;
                }
            }
            out.cursors.push(Cursor { item_id: item.item_id.clone(), cursor });
            out.added.extend(batch.added);
            out.modified.extend(batch.modified);
            out.removed.extend(batch.removed);
            break;
        }
    }
    Ok(out)
}

/// Saves the sync positions from plaid_sync, once its transactions are safely stored.
#[tauri::command]
pub fn plaid_commit(app: tauri::AppHandle, cursors: Vec<Cursor>) -> Result<(), String> {
    let mut items = load_items(&app)?;
    for c in cursors {
        if let Some(item) = items.iter_mut().find(|i| i.item_id == c.item_id) {
            item.cursor = c.cursor;
        }
    }
    save_items(&app, &items)
}

/// Starts an item's sync over from the beginning, so an account that was just matched to a stash gets its history.
/// Charges already in Hoard are matched by their Plaid id and updated in place, never added twice.
#[tauri::command]
pub fn plaid_reset_cursor(app: tauri::AppHandle, item_id: String) -> Result<(), String> {
    let mut items = load_items(&app)?;
    for item in items.iter_mut().filter(|i| i.item_id == item_id) {
        item.cursor = None;
    }
    save_items(&app, &items)
}

#[derive(Serialize)]
pub struct LinkedItem {
    item_id: String,
    env: String,
    institution: Option<String>,
}

/// Every bank connection this app holds, including ones whose accounts were never matched up.
#[tauri::command]
pub fn plaid_items(app: tauri::AppHandle) -> Result<Vec<LinkedItem>, String> {
    Ok(load_items(&app)?.into_iter().map(|i| LinkedItem { item_id: i.item_id, env: i.env, institution: i.institution }).collect())
}

/// Removes the connection at Plaid (/item/remove), which ends its billing, then forgets it here.
/// If Plaid can't be reached the token is kept so you can try again; a connection Plaid no longer knows is forgotten.
#[tauri::command]
pub async fn plaid_unlink(app: tauri::AppHandle, item_id: String) -> Result<(), String> {
    let mut items = load_items(&app)?;
    if let Some(item) = items.iter().find(|i| i.item_id == item_id) {
        if let Some(token) = crate::secrets::get(&token_key(&item_id)) {
            if let Err(e) = call(&item.env, "/item/remove", json!({ "access_token": token })).await {
                let gone = e.contains("ITEM_NOT_FOUND") || e.contains("INVALID_ACCESS_TOKEN");
                if !gone {
                    return Err(format!("Plaid didn't remove this connection, so it's still linked: {e}"));
                }
            }
        }
    }
    crate::secrets::remove(&token_key(&item_id));
    items.retain(|i| i.item_id != item_id);
    save_items(&app, &items)
}

// ---------- Hoard's leftover link ----------
// Hoard kept its own Plaid links (Keychain service local.hoard.app, plaid-items.json in its own folder),
// and both outlive deleting the app. These let Clack find that link and remove it at Plaid so it stops billing.

const HOARD: &str = "local.hoard.app";

fn hoard_items_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let parent = dir.parent().ok_or("No app folder")?;
    Ok(parent.join(HOARD).join("plaid-items.json"))
}

fn load_hoard_items(app: &tauri::AppHandle) -> Result<Vec<Item>, String> {
    let p = hoard_items_path(app)?;
    if !p.exists() {
        return Ok(vec![]);
    }
    let s = std::fs::read_to_string(p).map_err(|e| e.to_string())?;
    Ok(serde_json::from_str(&s).unwrap_or_default())
}

#[tauri::command]
pub fn plaid_hoard_items(app: tauri::AppHandle) -> Result<Vec<LinkedItem>, String> {
    Ok(load_hoard_items(&app)?.into_iter().map(|i| LinkedItem { item_id: i.item_id, env: i.env, institution: i.institution }).collect())
}

/// Hoard's keys first (the link was made with them), then Clack's.
fn hoard_keys(env: &str) -> Result<(String, String), String> {
    let slot = if env == "production" { "plaid_secret_production" } else { "plaid_secret_sandbox" };
    let id = crate::secrets::get_from(HOARD, "plaid_client_id");
    let secret = crate::secrets::get_from(HOARD, slot).or_else(|| crate::secrets::get_from(HOARD, "plaid_secret"));
    match (id, secret) {
        (Some(i), Some(s)) => Ok((i, s)),
        _ => keys(env),
    }
}

#[tauri::command]
pub async fn plaid_hoard_unlink(app: tauri::AppHandle, item_id: String) -> Result<(), String> {
    let mut items = load_hoard_items(&app)?;
    let Some(item) = items.iter().find(|i| i.item_id == item_id).cloned() else { return Ok(()) };
    let token = crate::secrets::get_from(HOARD, &token_key(&item_id))
        .ok_or("StashMe couldn't read Hoard's saved link. If a Keychain window asked, choose Allow and try again.")?;
    if let Err(e) = call_with(&item.env, "/item/remove", json!({ "access_token": token }), hoard_keys(&item.env)?).await {
        if !(e.contains("ITEM_NOT_FOUND") || e.contains("INVALID_ACCESS_TOKEN")) {
            return Err(format!("Plaid didn't remove Hoard's connection, so it's still linked: {e}"));
        }
    }
    crate::secrets::remove_from(HOARD, &token_key(&item_id));
    items.retain(|i| i.item_id != item_id);
    std::fs::write(hoard_items_path(&app)?, serde_json::to_string_pretty(&items).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}
