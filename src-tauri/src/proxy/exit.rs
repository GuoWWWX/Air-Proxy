use crate::AirResult;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::{net::IpAddr, time::Duration};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebsiteSample {
    first_ms: Option<u64>,
    reused_ms: Vec<u64>,
    status: Option<u16>,
    timed_out: bool,
    failed: bool,
}

pub fn website_url(input: &str) -> AirResult<reqwest::Url> {
    let invalid = "请填写不含账号密码的 HTTP 或 HTTPS 网站地址";
    let mut url = reqwest::Url::parse(input).map_err(|_| invalid)?;
    if !matches!(url.scheme(), "http" | "https") || url.host().is_none()
        || !url.username().is_empty() || url.password().is_some() || input.len() > 2048
    {
        return Err(invalid.into());
    }
    url.set_fragment(None);
    Ok(url)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Exit {
    ip: IpAddr,
    #[serde(skip_serializing_if = "Option::is_none")]
    country_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    region: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    city: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    quality: Option<&'static str>,
}

#[derive(Deserialize)]
struct Metadata {
    ip: IpAddr,
    geo: Option<Location>,
    network: Option<Network>,
    risk: Option<Risk>,
}

#[derive(Default, Deserialize)]
struct Location {
    country: Option<String>,
    region: Option<String>,
    city: Option<String>,
}

#[derive(Deserialize)]
struct Network {
    usage_type: Option<String>,
}

#[derive(Deserialize)]
struct Risk {
    level: Option<String>,
}

impl Exit {
    fn new(ip: IpAddr) -> Self {
        Self {
            ip,
            country_code: None,
            region: None,
            city: None,
            kind: None,
            quality: None,
        }
    }

    fn with_metadata(mut self, data: Metadata) -> Self {
        if data.ip != self.ip {
            return self;
        }

        let location = data.geo.unwrap_or_default();
        self.country_code = location
            .country
            .filter(|code| code.len() == 2 && code.bytes().all(|byte| byte.is_ascii_uppercase()));
        self.region = location.region.filter(|value| !value.is_empty());
        self.city = location.city.filter(|value| !value.is_empty());
        self.kind = match data
            .network
            .and_then(|network| network.usage_type)
            .as_deref()
        {
            Some("IDC") => Some("datacenter"),
            Some("DYN") => Some("residential"),
            Some("MOB") => Some("mobile"),
            Some("GTW") => Some("gateway"),
            _ => None,
        };
        self.quality = match data.risk.and_then(|risk| risk.level).as_deref() {
            Some("none") => Some("noEvidence"),
            Some("low") => Some("lowRisk"),
            Some("medium") => Some("mediumRisk"),
            Some("high") => Some("highRisk"),
            _ => None,
        };
        self
    }
}

pub async fn lookup(port: u16) -> AirResult<Exit> {
    let proxy =
        reqwest::Proxy::all(format!("http://127.0.0.1:{port}")).map_err(|_| "无法配置出口检测")?;
    let client = Client::builder()
        .no_proxy()
        .proxy(proxy)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(|_| "无法初始化出口检测")?;
    let ip = observed_ip(&client).await?;
    let exit = Exit::new(ip);
    Ok(match lookup_metadata(&client, ip).await {
        Ok(metadata) => exit.with_metadata(metadata),
        Err(_) => exit,
    })
}

pub async fn connectivity(port: u16, address: &str) -> AirResult<WebsiteSample> {
    let url = website_url(address)?;
    let proxy = reqwest::Proxy::all(format!("http://127.0.0.1:{port}")).map_err(|_| "无法配置连通检测")?;
    let client = Client::builder()
        .no_proxy()
        .proxy(proxy)
        .http1_only()
        .retry(reqwest::retry::never())
        .user_agent(concat!("Air-Proxy/", env!("CARGO_PKG_VERSION")))
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(|_| "无法初始化连通检测")?;
    Ok(measure_website(&client, url).await)
}

async fn measure_website(client: &Client, url: reqwest::Url) -> WebsiteSample {
    use hyper_util::client::legacy::connect::HttpInfo;
    let mut sample = WebsiteSample {
        first_ms: None, reused_ms: Vec::new(), status: None, timed_out: false, failed: false,
    };
    // Keep the built-in lightweight GET probes. Use HEAD on user pages to avoid downloading a site.
    let mut head = !matches!(url.path(), "/generate_204" | "/robots.txt");
    let mut original_socket = None;
    for _ in 0..4 {
        let start = std::time::Instant::now();
        let request = if head { client.head(url.clone()) } else { client.get(url.clone()) };
        let response = request.send().await;
        let elapsed = start.elapsed().as_millis() as u64;
        let mut response = match response {
            Ok(r) => r,
            Err(e) => {
                sample.timed_out = e.is_timeout();
                sample.failed = true;
                break;
            }
        };
        let status = response.status();
        if head && matches!(status.as_u16(), 405 | 501) {
            head = false;
            continue;
        }
        sample.status = Some(status.as_u16());
        let ok = match url.path() {
            "/generate_204" => status.as_u16() == 204,
            "/robots.txt" => status.as_u16() == 200,
            _ => status.is_success() || status.is_redirection(),
        };
        if !ok {
            sample.failed = true;
            break;
        }
        let socket = response.extensions().get::<HttpInfo>().map(HttpInfo::local_addr);
        if sample.first_ms.is_none() {
            sample.first_ms = Some(elapsed);
            original_socket = socket;
        } else if socket.is_some() && socket == original_socket {
            sample.reused_ms.push(elapsed);
        } else {
            break;
        }
        if socket.is_none() || response.headers().get("connection")
            .is_some_and(|v| v.as_bytes().eq_ignore_ascii_case(b"close")) {
            break;
        }
        // Consume only small bodies to enable keep-alive.
        let mut size = 0;
        loop {
            match response.chunk().await {
                Ok(Some(chunk)) => {
                    size += chunk.len();
                    if size > 65536 { return sample; }
                }
                Ok(None) => break,
                Err(_) => return sample,
            }
        }
    }
    sample
}

pub(crate) async fn observed_ip(client: &Client) -> AirResult<IpAddr> {
    use futures_util::{stream::FuturesUnordered, StreamExt};
    let mut checks = FuturesUnordered::new();
    for (i, url) in [
        "https://api64.ipify.org?format=json",
        "https://www.cloudflare.com/cdn-cgi/trace",
        "https://api.ipapi.is/",
    ].into_iter().enumerate() {
        checks.push(async move {
            tokio::time::sleep(Duration::from_millis(i as u64 * 800)).await;
            if url.ends_with("/trace") {
                let text = client.get(url).send().await.ok()?.error_for_status().ok()?.text().await.ok()?;
                text.lines().find_map(|line| line.strip_prefix("ip=")?.trim().parse().ok())
            } else {
                lookup_address(client, url).await.ok()
            }
        });
    }
    while let Some(result) = checks.next().await {
        if let Some(ip) = result { return Ok(ip); }
    }
    Err("无法通过当前出站检测出口 IP".into())
}

async fn lookup_address(client: &Client, url: &str) -> Result<IpAddr, reqwest::Error> {
    #[derive(Deserialize)]
    struct Address {
        ip: IpAddr,
    }
    let Address { ip } = client
        .get(url)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    Ok(ip)
}

async fn lookup_metadata(client: &Client, ip: IpAddr) -> Result<Metadata, reqwest::Error> {
    client
        .get(format!("https://ip99.com/v1/ip/{ip}"))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn exit_network_type_and_reputation_are_independent() {
        let ip = "203.0.113.24".parse().unwrap();
        for (usage, risk, expected_kind, expected_quality) in [
            ("IDC", "none", "datacenter", "noEvidence"),
            ("DYN", "high", "residential", "highRisk"),
            ("MOB", "low", "mobile", "lowRisk"),
            ("GTW", "medium", "gateway", "mediumRisk"),
        ] {
            let metadata = serde_json::from_value(json!({
                "ip": ip,
                "geo": { "country": "JP", "city": "Tokyo", "region": "" },
                "network": { "usage_type": usage },
                "risk": { "level": risk },
            }))
            .unwrap();
            let exit = Exit::new(ip).with_metadata(metadata);
            assert_eq!(exit.country_code.as_deref(), Some("JP"));
            assert_eq!(exit.city.as_deref(), Some("Tokyo"));
            assert_eq!(exit.region, None);
            assert_eq!(exit.kind, Some(expected_kind));
            assert_eq!(exit.quality, Some(expected_quality));
        }
    }

    #[test]
    fn uses_only_metadata_for_the_observed_exit_address() {
        let ip = "203.0.113.24".parse().unwrap();
        let other = serde_json::from_value(json!({
            "ip": "203.0.113.25",
            "geo": { "country": "US" },
            "network": { "usage_type": "IDC" },
        }))
        .unwrap();
        let exit = Exit::new(ip).with_metadata(other);
        assert_eq!(exit.ip, ip);
        assert_eq!(exit.country_code, None);
        assert_eq!(exit.kind, None);
    }

    #[test]
    fn website_addresses_are_safe_to_open() {
        for bad in ["ftp://example.com", "file:///C:/test", "javascript:alert(1)", "https://user:pw@example.com", ""] {
            assert!(website_url(bad).is_err());
        }
        assert_eq!(website_url("https://example.com/test#section").unwrap().as_str(), "https://example.com/test");
    }

    #[tokio::test]
    async fn website_probe_distinguishes_reuse_from_a_new_socket() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = website_url(&format!("http://{}/generate_204", listener.local_addr().unwrap())).unwrap();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            for _ in 0..4 {
                let mut buf = [0; 2048];
                assert!(stream.read(&mut buf).await.unwrap() > 0);
                stream.write_all(b"HTTP/1.1 204 No Content\r\n\r\n").await.unwrap();
            }
        });
        let client = Client::builder().no_proxy().timeout(Duration::from_secs(2)).build().unwrap();
        let result = measure_website(&client, url).await;
        assert!(!result.failed && result.first_ms.is_some());
        assert_eq!(result.reused_ms.len(), 3);
        server.await.unwrap();
    }

    #[tokio::test]
    async fn probes_connectivity_status_over_http() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server = tokio::spawn(async move {
            for response in [
                "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            ] {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf).await;
                stream.write_all(response.as_bytes()).await.unwrap();
                stream.shutdown().await.unwrap();
            }
        });

        let client = Client::builder().no_proxy().build().unwrap();
        let url = format!("http://{addr}/probe");

        let first = measure_website(&client, website_url(&url).unwrap()).await;
        assert!(first.first_ms.is_some() && first.reused_ms.is_empty() && !first.failed);
        let failed = measure_website(&client, website_url(&url).unwrap()).await;
        assert!(failed.failed && failed.status == Some(503));

        server.await.unwrap();
    }
}
