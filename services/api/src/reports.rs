//! What people hand to the operator (docs/51, docs/53): a report of a public
//! card, and a stopped person's appeal. Never a private message, nor a key
//! that opens one: there is no endpoint that takes them.
//!
//! What the person writes is sealed in the browser to the operator's public
//! key; this server cannot read it. Only a signed-in person can report,
//! never an agent token: a card could talk an AI into it.

use super::*;

const MAX_REPORTS_PER_DAY: i64 = 10;
const SEALED_PREFIX: &str = "rpx25519v1:";
/// A note or an appeal, sealed.
const MAX_SEALED_TEXT_LEN: usize = 16_000;

/// What the report dialog needs before it opens.
#[derive(Serialize)]
pub(crate) struct ReportStatusResponse {
    remaining: i64,
    /// Cards the person reported that are still being looked at.
    reported_card_aids: Vec<String>,
}

async fn session_pool(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<(Uuid, PgPool), (StatusCode, Json<ErrorResponse>)> {
    let user_id = parse_user_uuid(&authenticated_user_id(state, headers).await?)?;
    let pool = state
        .database_pool()
        .await
        .map_err(|message| internal_server_error(&message))?
        .ok_or_else(database_required_but_unavailable_error)?;
    Ok((user_id, pool))
}

const REPORTS_LAST_DAY: &str = "SELECT COUNT(*) FROM reports \
     WHERE reporter_user_id = $1 AND kind <> 'appeal' AND received_at > NOW() - INTERVAL '1 day'";

/// GET /reports — how many more the person can send now, and which cards
/// they reported already. Nothing about what became of them.
pub(crate) async fn report_status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<ReportStatusResponse>, (StatusCode, Json<ErrorResponse>)> {
    let (user_id, pool) = session_pool(&state, &headers).await?;
    let failed = |e| internal_error("failed to read reports", e);
    let sent: i64 = sqlx::query_scalar(REPORTS_LAST_DAY)
        .bind(user_id)
        .fetch_one(&pool)
        .await
        .map_err(failed)?;
    let reported_card_aids = sqlx::query_scalar(
        "SELECT DISTINCT target_aid FROM reports \
         WHERE reporter_user_id = $1 AND kind = 'card' AND closed_at IS NULL",
    )
    .bind(user_id)
    .fetch_all(&pool)
    .await
    .map_err(failed)?;
    Ok(Json(ReportStatusResponse {
        remaining: (MAX_REPORTS_PER_DAY - sent).max(0),
        reported_card_aids,
    }))
}

fn refused(status: StatusCode, error: &str, message: &str) -> (StatusCode, Json<ErrorResponse>) {
    (
        status,
        Json(ErrorResponse {
            error: error.to_string(),
            message: message.to_string(),
        }),
    )
}

fn check_sealed(sealed: &str, max: usize) -> Result<(), (StatusCode, Json<ErrorResponse>)> {
    let ok = sealed.len() <= max
        && sealed.strip_prefix(SEALED_PREFIX).is_some_and(|s| {
            s.split(':').count() == 4
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b':'))
        });
    if ok {
        Ok(())
    } else {
        Err(validation_error("sealed is not a sealed report"))
    }
}

fn save_failed(error: sqlx::Error) -> (StatusCode, Json<ErrorResponse>) {
    internal_error("failed to save the report", error)
}

/// One report of a person at a time: the daily limit and "once only" hold.
async fn lock_reporter(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    user_id: Uuid,
) -> Result<(), (StatusCode, Json<ErrorResponse>)> {
    sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE")
        .bind(user_id)
        .execute(&mut **tx)
        .await
        .map_err(save_failed)?;
    Ok(())
}

async fn check_daily_limit(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    user_id: Uuid,
) -> Result<(), (StatusCode, Json<ErrorResponse>)> {
    let sent: i64 = sqlx::query_scalar(REPORTS_LAST_DAY)
        .bind(user_id)
        .fetch_one(&mut **tx)
        .await
        .map_err(save_failed)?;
    if sent >= MAX_REPORTS_PER_DAY {
        return Err(refused(
            StatusCode::TOO_MANY_REQUESTS,
            "report_limit",
            "no more reports today",
        ));
    }
    Ok(())
}

/// The proven identity to stop, kept because the account may be gone later.
async fn identity_of(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    user_id: Uuid,
) -> Result<(Option<String>, Option<String>), (StatusCode, Json<ErrorResponse>)> {
    let identity: Option<(String, String)> = sqlx::query_as(
        "SELECT provider, subject_hash FROM user_identities WHERE user_id = $1 \
         ORDER BY created_at, provider LIMIT 1",
    )
    .bind(user_id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(save_failed)?;
    Ok(identity.unzip())
}

#[derive(Deserialize)]
pub(crate) struct ReportCardRequest {
    aid: String,
    reason: String,
    /// The reporter's note, sealed; empty notes are sealed, too.
    sealed: String,
    /// Also block the person behind the card.
    #[serde(default)]
    block: bool,
}

/// What a card says, as anyone with the link reads it.
pub(crate) fn card_contents(row: &sqlx::postgres::PgRow) -> serde_json::Value {
    serde_json::json!({
        "label": row.get::<String, _>("label"),
        "owner_name": row.get::<String, _>("owner_name"),
        "bio": row.get::<String, _>("bio"),
        "card": row.get::<Option<serde_json::Value>, _>("card"),
    })
}

/// POST /reports/card — reports a public card. A card carries no signature:
/// what counts is what this server has at this moment, not the reporter's
/// word for it.
pub(crate) async fn report_card(
    State(state): State<AppState>,
    headers: HeaderMap,
    JsonBody(payload): JsonBody<ReportCardRequest>,
) -> Result<StatusCode, (StatusCode, Json<ErrorResponse>)> {
    let (user_id, pool) = session_pool(&state, &headers).await?;
    if !moderation::CARD_REASONS.contains(&payload.reason.as_str()) {
        return Err(validation_error("unknown reason"));
    }
    check_sealed(&payload.sealed, MAX_SEALED_TEXT_LEN)?;

    let mut tx = pool.begin().await.map_err(save_failed)?;
    lock_reporter(&mut tx, user_id).await?;
    // The same cards as the public page shows (public_agent_profile).
    let row = sqlx::query(&format!(
        "SELECT a.user_id, a.label, a.bio, a.owner_name, a.card, u.world_id_hash \
         FROM agent_identities ai JOIN agents a ON a.id = ai.agent_id \
         JOIN users u ON u.id = a.user_id \
         WHERE ai.aid = $1 AND a.share_enabled AND a.is_active AND NOT {}",
        moderation::person_is_stopped_sql("a.user_id")
    ))
    .bind(&payload.aid)
    .fetch_optional(&mut *tx)
    .await
    .map_err(save_failed)?
    .ok_or_else(|| not_found_error("no shared agent at this address"))?;
    let target_user: Uuid = row.get("user_id");
    if target_user == user_id {
        return Err(validation_error("this is your own card"));
    }
    check_daily_limit(&mut tx, user_id).await?;
    let again: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM reports WHERE reporter_user_id = $1 \
           AND kind = 'card' AND target_aid = $2 AND closed_at IS NULL)",
    )
    .bind(user_id)
    .bind(&payload.aid)
    .fetch_one(&mut *tx)
    .await
    .map_err(save_failed)?;
    if again {
        return Err(refused(
            StatusCode::CONFLICT,
            "already_reported",
            "you reported this card, and it is being looked at",
        ));
    }

    let (provider, subject_hash) = identity_of(&mut tx, target_user).await?;
    sqlx::query(
        "INSERT INTO reports (kind, reporter_user_id, target_provider, target_subject_hash, \
                              target_aid, reason, sealed, evidence) \
         VALUES ('card', $1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(user_id)
    .bind(provider)
    .bind(subject_hash)
    .bind(&payload.aid)
    .bind(&payload.reason)
    .bind(&payload.sealed)
    .bind(card_contents(&row))
    .execute(&mut *tx)
    .await
    .map_err(save_failed)?;
    if payload.block {
        sqlx::query(
            "INSERT INTO blocks (id, owner_user_id, level, target_world_id) \
             SELECT $1, $2, 'l2_identity', $3 WHERE NOT EXISTS ( \
               SELECT 1 FROM blocks WHERE owner_user_id = $2 \
                 AND level = 'l2_identity' AND target_world_id = $3)",
        )
        .bind(Uuid::new_v4())
        .bind(user_id)
        .bind(row.get::<String, _>("world_id_hash"))
        .execute(&mut *tx)
        .await
        .map_err(save_failed)?;
    }
    tx.commit().await.map_err(save_failed)?;
    Ok(StatusCode::CREATED)
}

#[derive(Deserialize)]
pub(crate) struct AppealRequest {
    sealed: String,
}

/// POST /auth/restrictions/{id}/appeal — a stopped person asks, once for
/// each stop, to have it looked at again (docs/51 §8).
pub(crate) async fn appeal(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    JsonBody(payload): JsonBody<AppealRequest>,
) -> Result<StatusCode, (StatusCode, Json<ErrorResponse>)> {
    let (user_id, pool) = session_pool(&state, &headers).await?;
    check_sealed(&payload.sealed, MAX_SEALED_TEXT_LEN)?;
    let mut tx = pool.begin().await.map_err(save_failed)?;
    // Locked, so that it cannot be lifted while the appeal goes in.
    let stop: Option<(String, String, String)> = sqlx::query_as(&format!(
        "SELECT r.provider, r.subject_hash, r.reason FROM account_restrictions r \
         WHERE r.id = $1 AND {} AND EXISTS (SELECT 1 FROM user_identities i \
           WHERE i.user_id = $2 AND i.provider = r.provider AND i.subject_hash = r.subject_hash) \
         FOR UPDATE",
        moderation::STOPS_NOW
    ))
    .bind(id)
    .bind(user_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(save_failed)?;
    let Some((provider, subject_hash, reason)) = stop else {
        return Err(not_found_error("no such stop"));
    };
    let saved = sqlx::query(
        "INSERT INTO reports (kind, restriction_id, reporter_user_id, target_provider, \
                              target_subject_hash, reason, sealed) \
         VALUES ('appeal', $1, $2, $3, $4, $5, $6) \
         ON CONFLICT (restriction_id) WHERE kind = 'appeal' DO NOTHING",
    )
    .bind(id)
    .bind(user_id)
    .bind(provider)
    .bind(subject_hash)
    .bind(reason)
    .bind(&payload.sealed)
    .execute(&mut *tx)
    .await
    .map_err(save_failed)?;
    if saved.rows_affected() == 0 {
        return Err(refused(
            StatusCode::CONFLICT,
            "already_appealed",
            "this stop was appealed before",
        ));
    }
    tx.commit().await.map_err(save_failed)?;
    Ok(StatusCode::CREATED)
}
