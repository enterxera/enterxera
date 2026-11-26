use serde_json::{json, Value};
use worker::*;

const ANILIST_ENDPOINT: &str = "https://graphql.anilist.co";

fn with_cors_headers(mut resp: Response) -> Result<Response> {
    let headers = resp.headers_mut();
    headers.set("Access-Control-Allow-Origin", "*")?;
    headers.set("Access-Control-Allow-Methods", "GET, OPTIONS")?;
    headers.set("Access-Control-Allow-Headers", "Content-Type")?;
    headers.set("Cache-Control", "public, max-age=120, s-maxage=300")?;
    Ok(resp)
}

async fn query_anilist(query: &str, variables: Value) -> Result<Value> {
    let mut headers = Headers::new();
    headers.set("Content-Type", "application/json")?;
    headers.set("Accept", "application/json")?;

    let body = json!({
        "query": query,
        "variables": variables
    })
    .to_string();

    let mut init = RequestInit::new();
    init.with_method(Method::Post)
        .with_headers(headers)
        .with_body(Some(body.into()));

    let req = Request::new_with_init(ANILIST_ENDPOINT, &init)?;
    let mut resp = Fetch::Request(req).send().await?;
    let payload: Value = resp.json().await?;
    Ok(payload)
}

#[event(fetch)]
pub async fn main(req: Request, env: Env, _ctx: Context) -> Result<Response> {
    if req.method() == Method::Options {
        return with_cors_headers(Response::empty()?.with_status(204));
    }

    let router = Router::new();

    let response = router
        .get_async("/api/health", |_req, _ctx| async move {
            Response::from_json(&json!({
                "service": "EnterXEra Anime × AniList Rust Edge API",
                "upstream": ANILIST_ENDPOINT,
                "status": "operational",
                "runtime": "rust-cloudflare-worker-wasm"
            }))
        })
        .get_async("/api/anime", |req, _ctx| async move {
            let url = req.url()?;
            let mut search: Option<String> = None;
            let mut page: i64 = 1;
            let mut sort = "POPULARITY_DESC".to_string();

            for (k, v) in url.query_pairs() {
                match k.as_ref() {
                    "q" if !v.trim().is_empty() => search = Some(v.trim().to_string()),
                    "page" => page = v.parse::<i64>().unwrap_or(1).clamp(1, 50),
                    "sort" => sort = v.into_owned(),
                    _ => {}
                }
            }

            let gql = r#"
                query($page: Int, $search: String, $sort: [MediaSort]) {
                    Page(page: $page, perPage: 20) {
                        pageInfo { total currentPage lastPage hasNextPage }
                        media(type: ANIME, isAdult: false, search: $search, sort: $sort) {
                            id idMal format status episodes duration averageScore popularity
                            genres season seasonYear siteUrl
                            title { english romaji native }
                            coverImage { extraLarge large color }
                            bannerImage
                            studios(isMain: true) { nodes { name } }
                        }
                    }
                }
            "#;

            let data = query_anilist(
                gql,
                json!({
                    "page": page,
                    "search": search,
                    "sort": [sort]
                }),
            )
            .await?;
            Response::from_json(&data)
        })
        .get_async("/api/anime/:id", |_req, ctx| async move {
            let id = ctx
                .param("id")
                .and_then(|s| s.parse::<i64>().ok())
                .unwrap_or(0);
            if id <= 0 {
                return Response::from_json(&json!({ "error": "Invalid AniList ID" }))
                    .map(|r| r.with_status(400));
            }

            let gql = r#"
                query($id: Int!) {
                    Media(id: $id, type: ANIME, isAdult: false) {
                        id idMal format status description(asHtml: false)
                        episodes duration averageScore genres season seasonYear siteUrl
                        title { english romaji native }
                        coverImage { extraLarge large color }
                        bannerImage
                        trailer { id site thumbnail }
                        studios(isMain: true) { nodes { name } }
                    }
                }
            "#;

            let data = query_anilist(gql, json!({ "id": id })).await?;
            Response::from_json(&data)
        })
        .run(req, env)
        .await?;

    with_cors_headers(response)
}
