//! A file's bytes as a URL, for what can only load one: `<img>` and the PDF
//! viewer. The `alder` scheme (`alder://localhost/raw?worktree=…&path=…`;
//! `http://alder.localhost/raw?…` on Windows) answers with the file as it is
//! on disk, as it was in a revision (`revision`), or a blob (`oid`, `path`
//! then only gives the type).
//!
//! Only image and PDF types are served as such; anything else is a download.
//! Never sniffed, and an SVG (which can hold scripts) is sandboxed.

use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::Arc;

use alder_core::Alder;
use tauri::http::{Request, Response, StatusCode, header};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};

pub const SCHEME: &str = "alder";

pub fn handle<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let core = Arc::clone(&ctx.app_handle().state::<Arc<Alder>>());
    let uri = request.uri().to_string();
    // disk and git work: never on the thread that runs the webview
    tauri::async_runtime::spawn_blocking(move || responder.respond(serve(&core, &uri)));
}

fn serve(core: &Alder, uri: &str) -> Response<Cow<'static, [u8]>> {
    let Ok(url) = tauri::Url::parse(uri) else {
        return status(StatusCode::BAD_REQUEST, "bad url");
    };
    if url.path() == "/font" {
        return serve_font(&url);
    }
    if url.path() != "/raw" {
        return status(StatusCode::NOT_FOUND, "not found");
    }
    let q: HashMap<_, _> = url.query_pairs().into_owned().collect();
    let (Some(worktree), Some(path)) = (q.get("worktree"), q.get("path")) else {
        return status(StatusCode::BAD_REQUEST, "worktree and path are required");
    };
    let bytes = core
        .authorize(worktree)
        .and_then(|root| match (q.get("oid"), q.get("revision")) {
            (Some(oid), _) => core.read_raw_blob(&root, oid),
            (None, Some(rev)) => core.read_raw_at(&root, rev, path),
            (None, None) => core.read_raw(&root, path),
        });
    let bytes = match bytes {
        Ok(b) => b,
        Err(e) => {
            let code = match crate::error::CommandError::from(e).kind {
                crate::error::ErrorKind::NotFound => StatusCode::NOT_FOUND,
                crate::error::ErrorKind::Forbidden => StatusCode::FORBIDDEN,
                crate::error::ErrorKind::BadRequest => StatusCode::BAD_REQUEST,
                crate::error::ErrorKind::Internal => StatusCode::INTERNAL_SERVER_ERROR,
            };
            return status(code, "unavailable");
        }
    };
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    let pdf = mime.essence_str() == "application/pdf";
    let previewable = mime.type_() == mime_guess::mime::IMAGE || pdf;
    let content_type = if previewable {
        mime.essence_str().to_owned()
    } else {
        "application/octet-stream".to_owned()
    };
    let mut res = Response::builder()
        .header(header::CONTENT_TYPE, content_type)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        // files change under agents: never retain raw media previews in WKWebView's URLCache
        .header(header::CACHE_CONTROL, "no-store");
    // the PDF viewer is a plugin, which a sandbox would block; nothing else needs to run
    if !pdf {
        res = res.header(
            header::CONTENT_SECURITY_POLICY,
            "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'",
        );
    }
    res.body(Cow::Owned(bytes))
        .unwrap_or_else(|_| status(StatusCode::INTERNAL_SERVER_ERROR, "response"))
}

fn serve_font(url: &tauri::Url) -> Response<Cow<'static, [u8]>> {
    let q: HashMap<_, _> = url.query_pairs().into_owned().collect();
    let Some(family) = q.get("family") else {
        return status(StatusCode::BAD_REQUEST, "family is required");
    };
    let Ok(index) = q.get("index").map_or("0", String::as_str).parse::<usize>() else {
        return status(StatusCode::BAD_REQUEST, "bad index");
    };
    let Some((bytes, mime)) = crate::commands::system::read_font_face(family, index) else {
        return status(StatusCode::NOT_FOUND, "font not found");
    };
    Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CACHE_CONTROL, "public, max-age=3600")
        .body(Cow::Owned(bytes))
        .unwrap_or_else(|_| status(StatusCode::INTERNAL_SERVER_ERROR, "response"))
}

fn status(code: StatusCode, message: &'static str) -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .status(code)
        .header(header::CONTENT_TYPE, "text/plain")
        .body(Cow::Borrowed(message.as_bytes()))
        .expect("static response")
}
