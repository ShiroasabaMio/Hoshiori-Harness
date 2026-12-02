//! WebView2 adds the in-memory owner credential only to the owned Core origin.
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
use tauri::{Url, webview::PlatformWebview};
use webview2_com::{
    CoTaskMemPWSTR, Microsoft::Web::WebView2::Win32::*, WebResourceRequestedEventHandler,
};
use windows_core::{HSTRING, Interface, Result, w};

#[derive(Clone)]
struct ActiveCredential {
    core: Url,
    cookie_header: HSTRING,
}

#[derive(Default)]
pub(crate) struct AuthState {
    active: Arc<Mutex<Option<ActiveCredential>>>,
    registered: AtomicBool,
}

impl AuthState {
    pub(crate) fn clear(&self) {
        *self.active.lock().expect("webview auth state") = None;
    }

    pub(crate) fn authenticate(
        &self,
        webview: PlatformWebview,
        core: Url,
        secret: String,
    ) -> Result<()> {
        // Tauri calls this on the WebView2 apartment thread before the Core page loads.
        unsafe {
            let view = webview.controller().CoreWebView2()?;
            let filters: ICoreWebView2_22 = view.cast()?;
            let manager = view.cast::<ICoreWebView2_2>()?.CookieManager()?;

            let previous = self
                .active
                .lock()
                .expect("webview auth state")
                .replace(ActiveCredential {
                    core: core.clone(),
                    cookie_header: HSTRING::from(format!("dsh-desktop-session={secret}")),
                });

            if let Some(prev) = previous {
                let prev_pattern = HSTRING::from(format!("{}*", prev.core.as_str()));
                let _ = filters.RemoveWebResourceRequestedFilterWithRequestSourceKinds(
                    &prev_pattern,
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                    COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_DOCUMENT,
                );
                if let Some(prev_host) = prev.core.host_str() {
                    let prev_host = HSTRING::from(prev_host);
                    let _ = manager.DeleteCookiesWithDomainAndPath(
                        w!("dsh-desktop-session"),
                        &prev_host,
                        w!("/api/remote.mux"),
                    );
                }
            }

            let host = HSTRING::from(core.host_str().expect("Core host"));
            let pattern = HSTRING::from(format!("{}*", core.as_str()));
            filters.AddWebResourceRequestedFilterWithRequestSourceKinds(
                &pattern,
                COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_DOCUMENT,
            )?;
            // WebView2 does not apply modified Cookie headers to WebSocket upgrades.
            // The incognito profile uses a fresh loopback IP and a mux-only cookie.
            let stream_cookie = manager.CreateCookie(
                w!("dsh-desktop-session"),
                &HSTRING::from(&secret),
                &host,
                w!("/api/remote.mux"),
            )?;
            stream_cookie.SetIsHttpOnly(true)?;
            stream_cookie.SetSameSite(COREWEBVIEW2_COOKIE_SAME_SITE_KIND_STRICT)?;
            manager.AddOrUpdateCookie(&stream_cookie)?;

            if !self.registered.swap(true, Ordering::AcqRel) {
                let active = Arc::clone(&self.active);
                let handler = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                    if let Some(args) = args {
                        let current = active.lock().expect("webview auth state").clone();
                        if let Some(current) = current {
                            let request = args.Request()?;
                            let mut uri = windows_core::PWSTR::null();
                            request.Uri(&mut uri)?;
                            let uri = CoTaskMemPWSTR::from(uri);
                            if Url::parse(&uri.to_string())
                                .is_ok_and(|url| matches_core(&url, &current.core))
                            {
                                request
                                    .Headers()?
                                    .SetHeader(w!("Cookie"), &current.cookie_header)?;
                            }
                        }
                    }
                    Ok(())
                }));
                let mut token = 0;
                view.add_WebResourceRequested(&handler, &mut token)?;
            }
        }
        Ok(())
    }
}

pub(crate) fn matches_core(url: &Url, core: &Url) -> bool {
    matches!(url.scheme(), "http" | "ws")
        && url.host() == core.host()
        && url.port() == core.port()
        && url.username().is_empty()
        && url.password().is_none()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credential_is_scoped_to_the_owned_port_and_transport() {
        let core = Url::parse("http://127.0.0.1:32001/").unwrap();
        for target in [
            "http://127.0.0.1:32001/api",
            "ws://127.0.0.1:32001/api/remote.mux",
        ] {
            assert!(matches_core(&Url::parse(target).unwrap(), &core));
        }
        for target in [
            "http://127.0.0.1:32002/",
            "http://localhost:32001/",
            "https://127.0.0.1:32001/",
            "http://127.0.0.1:32001@external.example/",
            "http://owner@127.0.0.1:32001/",
        ] {
            assert!(!matches_core(&Url::parse(target).unwrap(), &core));
        }
    }
}
