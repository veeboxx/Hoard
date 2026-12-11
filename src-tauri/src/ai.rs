//! One call to the chosen chat model. Anthropic's Messages API, or any OpenAI-compatible server (OpenAI, Ollama, LM Studio).

use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
pub struct Turn {
    role: String,
    content: String,
}

fn err_text(v: &Value) -> String {
    v.pointer("/error/message").and_then(Value::as_str).unwrap_or("the model returned an error").to_string()
}

#[tauri::command]
pub async fn ai_chat(provider: String, model: String, base_url: String, system: String, messages: Vec<Turn>) -> Result<String, String> {
    let client = reqwest::Client::new();
    let msgs: Vec<Value> = messages
        .iter()
        .filter(|m| m.role == "user" || m.role == "assistant")
        .map(|m| json!({ "role": m.role, "content": m.content }))
        .collect();
    match provider.as_str() {
        "anthropic" => {
            let key = crate::secrets::get("anthropic_api_key").ok_or("Add your Anthropic API key in Settings › Chat model.")?;
            let res = client
                .post("https://api.anthropic.com/v1/messages")
                .header("x-api-key", key)
                .header("anthropic-version", "2023-06-01")
                .json(&json!({ "model": model, "max_tokens": 900, "system": system, "messages": msgs }))
                .send()
                .await
                .map_err(|e| format!("couldn't reach Anthropic ({e})"))?;
            let ok = res.status().is_success();
            let v: Value = res.json().await.map_err(|e| e.to_string())?;
            if !ok {
                return Err(err_text(&v));
            }
            let text: String = v["content"]
                .as_array()
                .map(|parts| parts.iter().filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join(""))
                .unwrap_or_default();
            if text.is_empty() { Err("the model sent an empty answer".into()) } else { Ok(text) }
        }
        "openai" => {
            let base = base_url.trim_end_matches('/');
            if !(base.starts_with("https://") || base.starts_with("http://localhost") || base.starts_with("http://127.0.0.1")) {
                return Err("The server address must start with https://, or be on this Mac (http://localhost).".into());
            }
            let mut all = vec![json!({ "role": "system", "content": system })];
            all.extend(msgs);
            let mut req = client.post(format!("{base}/chat/completions")).json(&json!({ "model": model, "messages": all, "temperature": 0.3 }));
            if let Some(key) = crate::secrets::get("openai_api_key") {
                if base.starts_with("https://") {
                    req = req.bearer_auth(key);
                }
            }
            let res = req.send().await.map_err(|e| format!("couldn't reach {base} ({e})"))?;
            let ok = res.status().is_success();
            let v: Value = res.json().await.map_err(|e| e.to_string())?;
            if !ok {
                return Err(err_text(&v));
            }
            v.pointer("/choices/0/message/content").and_then(Value::as_str).map(str::to_string).ok_or("the model sent an empty answer".into())
        }
        _ => Err("No chat model is set up.".into()),
    }
}
