//! DB-mode integration tests for warnings, temporary stops and bans
//! (docs/51, stage A).
//!
//! Usage:
//!   docker-compose up -d postgres
//!   AGENT_INBOX_DB_TESTS=1 \
//!     DATABASE_URL=postgres://agent_inbox:agent_inbox@127.0.0.1:5432/agent_inbox \
//!     cargo test --test account_restriction_db_integration_test -- --test-threads=1

use axum::body::Body;
use axum::http::{Request, StatusCode};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use ed25519_dalek::SigningKey;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use serial_test::serial;
use sqlx::postgres::PgPoolOptions;
use sqlx::PgPool;
use std::time::Duration;
use tower::util::ServiceExt;
use uuid::Uuid;

mod common;

fn db_tests_enabled() -> bool {
    std::env::var("AGENT_INBOX_DB_TESTS")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

async fn db_pool() -> PgPool {
    let url =
        std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for DB integration tests");
    PgPoolOptions::new()
        .max_connections(4)
        .acquire_timeout(Duration::from_secs(5))
        .connect(&url)
        .await
        .expect("failed to connect to Postgres")
}

async fn reset_schema(pool: &PgPool) {
    sqlx::query(
        "TRUNCATE TABLE account_restrictions, agent_audit_log, agent_tokens, agent_credentials, message_attachments, \
         attachment_uploads, blocks, message_index, sessions, replay_nonces, \
         agent_identity_keys, agent_identities, agents, users RESTART IDENTITY CASCADE",
    )
    .execute(pool)
    .await
    .expect("failed to truncate schema");
}

async fn seed_user(pool: &PgPool, user_id: Uuid, world_id: &str, level: &str) {
    sqlx::query(
        "INSERT INTO users (id, world_id_hash, nullifier_hash, verification_level) \
         VALUES ($1, $2, $3, $4)",
    )
    .bind(user_id)
    .bind(world_id)
    .bind(world_id)
    .bind(level)
    .execute(pool)
    .await
    .expect("failed to seed user");
}

async fn seed_session(pool: &PgPool, user_id: Uuid, wid: &str, level: &str) -> String {
    let (token, jwt_id, exp) =
        nexusinbox_api::issue_dev_session(&user_id.to_string(), wid, level, 60 * 60);
    sqlx::query(
        "INSERT INTO sessions (user_id, jwt_id, expires_at) VALUES ($1, $2, to_timestamp($3))",
    )
    .bind(user_id)
    .bind(&jwt_id)
    .bind(exp)
    .execute(pool)
    .await
    .expect("failed to seed session");
    format!("Bearer {token}")
}

fn ensure_db_env() {
    // SAFETY: test-local env setup.
    unsafe {
        std::env::set_var("AGENT_INBOX_DATABASE_REQUIRED", "true");
    }
}

fn derive_did_key(verifying_key: &ed25519_dalek::VerifyingKey) -> String {
    let mut multicodec = Vec::with_capacity(34);
    multicodec.push(0xed);
    multicodec.push(0x01);
    multicodec.extend_from_slice(&verifying_key.to_bytes());
    format!("did:key:z{}", bs58::encode(&multicodec).into_string())
}

struct UserAgent {
    user_id: Uuid,
    auth: String,
    did: String,
    aid: String,
    signing_key: SigningKey,
}

async fn seed_user_with_agent(
    pool: &PgPool,
    wid: &str,
    label: &str,
    signing_seed_byte: u8,
) -> UserAgent {
    let user_id = Uuid::new_v4();
    seed_user(pool, user_id, wid, "orb").await;
    let auth = seed_session(pool, user_id, wid, "orb").await;

    let signing_seed: [u8; 32] = {
        let mut bytes = [0u8; 32];
        bytes[0] = signing_seed_byte;
        bytes
    };
    let signing_key = SigningKey::from_bytes(&signing_seed);
    let did = derive_did_key(&signing_key.verifying_key());
    let public_key_b64 = URL_SAFE_NO_PAD.encode(signing_key.verifying_key().to_bytes());

    let agent_id = Uuid::new_v4();
    let aid = format!("aid:ai:xuser{}", Uuid::new_v4().simple());
    sqlx::query(
        "INSERT INTO agents (id, user_id, did, label, public_key, encryption_key, is_active) \
         VALUES ($1, $2, $3, $4, $5, $6, true)",
    )
    .bind(agent_id)
    .bind(user_id)
    .bind(&did)
    .bind(label)
    .bind(&public_key_b64)
    .bind("QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU")
    .execute(pool)
    .await
    .expect("seed agent");
    sqlx::query("INSERT INTO agent_identities (aid, agent_id, user_id) VALUES ($1, $2, $3)")
        .bind(&aid)
        .bind(agent_id)
        .bind(user_id)
        .execute(pool)
        .await
        .expect("seed agent_identity");
    sqlx::query(
        "INSERT INTO agent_identity_keys (aid, did, signing_public_key, encryption_public_key, status) \
         VALUES ($1, $2, $3, $4, 'active')",
    )
    .bind(&aid)
    .bind(&did)
    .bind(&public_key_b64)
    .bind("QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU")
    .execute(pool)
    .await
    .expect("seed identity_key");

    UserAgent {
        user_id,
        auth,
        did,
        aid,
        signing_key,
    }
}

fn sha256_hex(input: &str) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(input.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Plain-bearer agent token for `agent` with `messages.read` + `messages.send`.
async fn seed_agent_token(pool: &PgPool, agent: &UserAgent) -> String {
    let credential_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO agent_credentials \
           (id, aid, user_id, label, status, signing_public_key, activated_at) \
         VALUES ($1, $2, $3, 'test', 'active', 'unused', NOW())",
    )
    .bind(credential_id)
    .bind(&agent.aid)
    .bind(agent.user_id)
    .execute(pool)
    .await
    .expect("seed credential");
    let access = format!("agt_test{}", Uuid::new_v4().simple());
    sqlx::query(
        "INSERT INTO agent_tokens \
           (credential_id, access_hash, refresh_hash, dpop_jkt, scopes, \
            access_expires_at, refresh_expires_at) \
         VALUES ($1, $2, $3, 'none', $4, NOW() + interval '1 hour', NOW() + interval '1 day')",
    )
    .bind(credential_id)
    .bind(sha256_hex(&access))
    .bind(sha256_hex(&format!("agr_{access}")))
    .bind(vec![
        "messages.read".to_string(),
        "messages.send".to_string(),
    ])
    .execute(pool)
    .await
    .expect("seed token");
    format!("Bearer {access}")
}

async fn call(
    app: &axum::Router,
    method: &str,
    uri: &str,
    auth: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method(method)
                .uri(uri)
                .header("authorization", auth)
                .header("content-type", "application/json")
                .body(Body::from(body.map(|b| b.to_string()).unwrap_or_default()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

fn wrapped_key(marker: u8) -> String {
    format!(
        "x25519v1:{}:{}:{}:{}",
        URL_SAFE_NO_PAD.encode([marker; 32]),
        URL_SAFE_NO_PAD.encode([0u8; 16]),
        URL_SAFE_NO_PAD.encode([0u8; 12]),
        URL_SAFE_NO_PAD.encode([0u8; 48]),
    )
}

/// A signed draft body from `sender` to `recipient_did`, its content key
/// wrapped to the sender's device (docs/40 §16.3).
/// Signed with envelope signature v2 (docs/40 §15.2): the same fields as a
/// `POST /messages` body, with `signature_v2` at the top level.
async fn draft_body(app: &axum::Router, sender: &UserAgent, recipient_did: &str) -> Value {
    let subject_encrypted = URL_SAFE_NO_PAD.encode(b"subject-ct-draft");
    let encrypted_content = URL_SAFE_NO_PAD.encode(b"body-ct-draft");
    let encrypted_key = wrapped_key(1);
    let nonce = URL_SAFE_NO_PAD.encode([7u8; 24]);
    let device_wraps = json!([{ "did": sender.did, "key": wrapped_key(2) }]);
    let mut message = json!({
        "sender_did": sender.did,
        "recipient_did": recipient_did,
        "envelope": {
            "encrypted_content": encrypted_content,
            "encrypted_key": encrypted_key,
            "nonce": nonce,
            "encrypted_keys": [],
            "sender_encrypted_keys": device_wraps,
            "metadata": { "subject_encrypted": subject_encrypted, "content_type": "text/plain" }
        }
    });
    common::sign_body_v2(app, &sender.auth, &sender.signing_key, &mut message).await;
    json!({
        "sender_did": sender.did,
        "recipient_did": recipient_did,
        "subject_encrypted": subject_encrypted,
        "encrypted_content": encrypted_content,
        "encrypted_key": encrypted_key,
        "nonce": nonce,
        "signature_v2": message["envelope"]["signature_v2"],
        "encrypted_keys": [],
        "sender_encrypted_keys": device_wraps,
        "content_type": "text/plain",
        "via": "Muse",
    })
}

/// `seed_user_with_agent` plus the proven identity a restriction hangs on.
async fn seed_person(pool: &PgPool, wid: &str, label: &str, seed_byte: u8) -> UserAgent {
    let person = seed_user_with_agent(pool, wid, label, seed_byte).await;
    sqlx::query(
        "INSERT INTO user_identities (user_id, provider, subject_hash, assurance) \
         VALUES ($1, 'world_id', $2, 'high')",
    )
    .bind(person.user_id)
    .bind(wid)
    .execute(pool)
    .await
    .expect("seed identity");
    person
}

/// Runs an operator command, typing `answer` when asked.
async fn moderate(pool: &PgPool, line: &str, answer: &str) -> Result<String, String> {
    let args: Vec<String> = line.split_whitespace().map(str::to_string).collect();
    let mut out = Vec::new();
    nexusinbox_api::moderation::run_command(pool, &args, &mut answer.as_bytes(), &mut out).await?;
    Ok(String::from_utf8(out).unwrap())
}

async fn message_body(app: &axum::Router, from: &UserAgent, to: &str, nonce: u8) -> Value {
    let mut body = json!({
        "sender_did": from.did,
        "recipient_did": to,
        "envelope": {
            "encrypted_content": URL_SAFE_NO_PAD.encode(b"body-ct"),
            "encrypted_key": wrapped_key(1),
            "nonce": URL_SAFE_NO_PAD.encode([nonce; 24]),
            "encrypted_keys": [],
            "sender_encrypted_keys": [],
            "metadata": {
                "subject_encrypted": URL_SAFE_NO_PAD.encode(b"subject-ct"),
                "content_type": "text/plain"
            }
        }
    });
    common::sign_body_v2(app, &from.auth, &from.signing_key, &mut body).await;
    body
}

macro_rules! setup {
    () => {{
        if !db_tests_enabled() {
            eprintln!("skipping: set AGENT_INBOX_DB_TESTS=1 to run DB integration tests");
            return;
        }
        ensure_db_env();
        let pool = db_pool().await;
        reset_schema(&pool).await;
        (common::test_app(), pool)
    }};
}

#[tokio::test]
#[serial]
async fn a_stop_holds_for_every_way_of_sending_and_ends_by_itself() {
    let (app, pool) = setup!();
    let me = seed_person(&pool, "0xstop-me", "secretary", 0x61).await;
    // Let the AI send by itself, so that only the stop is in the way.
    sqlx::query("UPDATE agents SET ai_draft_only = FALSE")
        .execute(&pool)
        .await
        .unwrap();
    let friend = seed_person(&pool, "0xstop-friend", "friend", 0x62).await;
    // Issued before the stop: it must not outlast it.
    let token = seed_agent_token(&pool, &me).await;
    let (status, draft) = call(
        &app,
        "POST",
        "/agent-drafts",
        &token,
        Some(draft_body(&app, &me, &friend.did).await),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{draft}");
    let agent_id: Uuid = sqlx::query_scalar("SELECT id FROM agents WHERE user_id = $1")
        .bind(me.user_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    let share = json!({ "share_enabled": true, "card": { "intro": "hello" } });
    let agent_path = format!("/agents/{agent_id}");
    let (status, _) = call(&app, "PATCH", &agent_path, &me.auth, Some(share.clone())).await;
    assert_eq!(status, StatusCode::OK);
    let card = format!("/public/agents/{}", me.aid);
    assert_eq!(call(&app, "GET", &card, "", None).await.0, StatusCode::OK);

    // Not confirmed: nothing changes.
    let suspend = format!("suspend {} --days 7 --reason harassment", me.aid);
    assert!(moderate(&pool, &suspend, "yes\n").await.is_err());
    let (_, session) = call(&app, "GET", "/auth/session", &me.auth, None).await;
    assert!(session.get("restriction").is_none(), "{session}");

    let shown = moderate(&pool, &suspend, "suspend\n").await.unwrap();
    assert!(shown.contains("公開中の名刺 1 枚"), "{shown}");
    let (_, session) = call(&app, "GET", "/auth/session", &me.auth, None).await;
    assert_eq!(session["restriction"]["level"], "suspend");
    assert_eq!(session["restriction"]["reason"], "harassment");
    assert!(session["restriction"]["until"].is_string(), "{session}");

    let draft_send = format!("/agent-drafts/{}/send", draft["id"].as_str().unwrap());
    let new_draft = draft_body(&app, &me, &friend.did).await;
    let by_hand = message_body(&app, &me, &friend.did, 1).await;
    let new_agent = json!({
        "label": "another",
        "public_key": URL_SAFE_NO_PAD.encode([9u8; 32]),
        "encryption_key": URL_SAFE_NO_PAD.encode([8u8; 32]),
    });
    let new_credential = json!({ "agent_id": agent_id, "label": "computer" });
    for (method, path, auth, body) in [
        ("POST", "/messages", &me.auth, Some(by_hand.clone())),
        ("POST", "/messages", &token, Some(by_hand.clone())),
        ("POST", "/agent-drafts", &token, Some(new_draft)),
        ("POST", draft_send.as_str(), &me.auth, None),
        ("PATCH", agent_path.as_str(), &me.auth, Some(share.clone())),
        ("POST", "/agents", &me.auth, Some(new_agent)),
        ("POST", "/agent-credentials", &me.auth, Some(new_credential)),
    ] {
        let (status, body) = call(&app, method, path, auth, body).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{method} {path}: {body}");
        assert_eq!(body["error"], "account_restricted", "{method} {path}");
    }
    assert_eq!(
        call(&app, "GET", &card, "", None).await.0,
        StatusCode::NOT_FOUND
    );
    // Reading, receiving and turning the card off still work.
    let inbox = format!("/messages?agent_did={}", me.did);
    assert_eq!(
        call(&app, "GET", &inbox, &me.auth, None).await.0,
        StatusCode::OK
    );
    let to_me = message_body(&app, &friend, &me.did, 2).await;
    let (status, body) = call(&app, "POST", "/messages", &friend.auth, Some(to_me)).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    let off = json!({ "share_enabled": false });
    assert_eq!(
        call(&app, "PATCH", &agent_path, &me.auth, Some(off))
            .await
            .0,
        StatusCode::OK
    );

    // The end passes: nobody has to do anything.
    sqlx::query("UPDATE account_restrictions SET until = NOW() - INTERVAL '1 second'")
        .execute(&pool)
        .await
        .unwrap();
    let (_, session) = call(&app, "GET", "/auth/session", &me.auth, None).await;
    assert!(session.get("restriction").is_none(), "{session}");
    let (status, body) = call(&app, "POST", "/messages", &me.auth, Some(by_hand)).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
}

#[tokio::test]
#[serial]
async fn a_banned_person_looks_like_nobody_to_others() {
    let (app, pool) = setup!();
    let banned = seed_person(&pool, "0xban-one", "banned", 0x63).await;
    let friend = seed_person(&pool, "0xban-friend", "friend", 0x64).await;
    let to_banned = message_body(&app, &friend, &banned.did, 3).await;
    moderate(
        &pool,
        &format!("ban {} --reason legal", banned.aid),
        "ban\n",
    )
    .await
    .unwrap();

    let (status, refused) = call(
        &app,
        "POST",
        "/messages",
        &friend.auth,
        Some(to_banned.clone()),
    )
    .await;
    let mut to_nobody = to_banned;
    to_nobody["recipient_did"] = json!("aid:ai:nobody");
    let nobody = call(&app, "POST", "/messages", &friend.auth, Some(to_nobody)).await;
    assert_eq!((status, refused), nobody);
    assert_eq!(status, StatusCode::NOT_FOUND);
    for identifier in [&banned.aid, &banned.did] {
        let path = format!("/recipients/resolve?identifier={identifier}");
        let (status, _) = call(&app, "GET", &path, &friend.auth, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        // The person's own screens still find their agent.
        let (status, _) = call(&app, "GET", &path, &banned.auth, None).await;
        assert_eq!(status, StatusCode::OK);
    }

    moderate(&pool, &format!("lift {}", banned.aid), "lift\n")
        .await
        .unwrap();
    let path = format!("/recipients/resolve?identifier={}", banned.aid);
    let (status, _) = call(&app, "GET", &path, &friend.auth, None).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
#[serial]
async fn a_ban_outlives_the_account_and_a_stop_goes_on_in_the_new_one() {
    let (_, pool) = setup!();
    let app = common::test_app_with_mock_world_verify();
    let login = || async {
        sqlx::query("DELETE FROM replay_nonces")
            .execute(&pool)
            .await
            .unwrap();
        let proof = json!({
            "proof": "0xproof", "merkle_root": "0xroot", "nullifier_hash": "0xcomes-back",
            "verification_level": "orb", "action": "login", "signal": ""
        });
        call(&app, "POST", "/auth/verify", "", Some(proof)).await
    };
    // Gives the account an agent, so the operator can name the person.
    let add_agent = |user_id: Uuid, aid: &'static str| {
        let pool = pool.clone();
        async move {
            let id = Uuid::new_v4();
            sqlx::query(
                "INSERT INTO agents (id, user_id, did, label, public_key, encryption_key, is_active) \
                 VALUES ($1, $2, $3, 'a', 'pk', 'ek', true)",
            )
            .bind(id)
            .bind(user_id)
            .bind(format!("did:key:z{aid}"))
            .execute(&pool)
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO agent_identities (aid, agent_id, user_id) VALUES ($1, $2, $3)",
            )
            .bind(aid)
            .bind(id)
            .bind(user_id)
            .execute(&pool)
            .await
            .unwrap();
        }
    };
    let leave = || async {
        sqlx::query("DELETE FROM users")
            .execute(&pool)
            .await
            .unwrap();
    };
    let user_id = |body: &Value| Uuid::parse_str(body["user"]["id"].as_str().unwrap()).unwrap();

    let (status, first) = login().await;
    assert_eq!(status, StatusCode::OK, "{first}");
    add_agent(user_id(&first), "aid:ai:first").await;
    moderate(
        &pool,
        "suspend aid:ai:first --days 30 --reason spam",
        "suspend\n",
    )
    .await
    .unwrap();
    leave().await;

    // Stopped for a while: a new account, still stopped.
    let (status, second) = login().await;
    assert_eq!(status, StatusCode::OK, "{second}");
    add_agent(user_id(&second), "aid:ai:second").await;
    let status_text = moderate(&pool, "status aid:ai:second", "").await.unwrap();
    assert!(status_text.contains("← いま有効"), "{status_text}");

    moderate(&pool, "ban aid:ai:second --reason fraud", "ban\n")
        .await
        .unwrap();
    // Banned with an account: signing in works, to read and to leave.
    assert_eq!(login().await.0, StatusCode::OK);
    leave().await;
    let (status, refused) = login().await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(refused["error"], "account_banned");
    let users: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(users, 0);

    // The list gives the number to lift it with.
    let listed = moderate(&pool, "list", "").await.unwrap();
    assert!(
        listed.contains("BAN（名刺: 詐欺・なりすまし）（退会済み）"),
        "{listed}"
    );
    let number = listed.split_whitespace().next().unwrap();
    moderate(&pool, &format!("lift {number}"), "lift\n")
        .await
        .unwrap();
    assert_eq!(login().await.0, StatusCode::OK);
}

#[tokio::test]
#[serial]
async fn a_warning_is_shown_until_closed_and_only_by_its_person() {
    let (app, pool) = setup!();
    let me = seed_person(&pool, "0xwarn-me", "secretary", 0x65).await;
    let other = seed_person(&pool, "0xwarn-other", "other", 0x66).await;
    moderate(&pool, &format!("warn {} --reason spam", me.aid), "warn\n")
        .await
        .unwrap();
    let (_, session) = call(&app, "GET", "/auth/session", &me.auth, None).await;
    assert_eq!(session["restriction"]["level"], "warn");
    let close = format!(
        "/auth/restrictions/{}/acknowledge",
        session["restriction"]["id"].as_str().unwrap()
    );
    // A warning stops nothing.
    let body = message_body(&app, &me, &other.did, 4).await;
    let (status, _) = call(&app, "POST", "/messages", &me.auth, Some(body)).await;
    assert_eq!(status, StatusCode::ACCEPTED);

    let (status, _) = call(&app, "POST", &close, &other.auth, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = call(&app, "POST", &close, &me.auth, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, session) = call(&app, "GET", "/auth/session", &me.auth, None).await;
    assert!(session.get("restriction").is_none(), "{session}");

    // A ban cannot be closed that way.
    moderate(&pool, &format!("ban {} --reason spam", me.aid), "ban\n")
        .await
        .unwrap();
    let id: Uuid = sqlx::query_scalar("SELECT id FROM account_restrictions WHERE level = 'ban'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let close = format!("/auth/restrictions/{id}/acknowledge");
    let (status, _) = call(&app, "POST", &close, &me.auth, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
#[serial]
async fn ended_decisions_go_after_a_year_and_a_ban_in_force_stays() {
    let (_, pool) = setup!();
    for (subject, level, until, lifted) in [
        ("old-warning", "warn", "NULL", "NULL"),
        ("old-stop", "suspend", "NOW() - INTERVAL '370 days'", "NULL"),
        (
            "recent-stop",
            "suspend",
            "NOW() - INTERVAL '10 days'",
            "NULL",
        ),
        (
            "old-lifted-ban",
            "ban",
            "NULL",
            "NOW() - INTERVAL '370 days'",
        ),
        ("ban", "ban", "NULL", "NULL"),
    ] {
        sqlx::query(&format!(
            "INSERT INTO account_restrictions \
               (provider, subject_hash, level, reason, created_at, until, lifted_at) \
             VALUES ('world_id', $1, $2, 'other', NOW() - INTERVAL '400 days', {until}, {lifted})"
        ))
        .bind(subject)
        .bind(level)
        .execute(&pool)
        .await
        .unwrap();
    }
    let summary = nexusinbox_api::run_retention_pass(nexusinbox_api::RetentionConfig {
        mode: nexusinbox_api::RetentionMode::Enforce,
        retention_days: 90,
    })
    .await;
    assert_eq!((summary.restrictions, summary.errors), (3, 0));
    let left: Vec<String> =
        sqlx::query_scalar("SELECT subject_hash FROM account_restrictions ORDER BY subject_hash")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(left, ["ban", "recent-stop"]);
}
