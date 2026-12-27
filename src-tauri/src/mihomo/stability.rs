use super::{Kernel, NetworkSettings};
use crate::{chains::selected_node_configs, subscriptions::Node, AirResult};
use hyper_util::client::legacy::connect::HttpInfo;
use serde::Serialize;
use serde_yaml::Mapping;
use std::{path::Path, time::{Duration, Instant}};

const TARGET: &str = "https://daily-cloudcode-pa.googleapis.com/";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub ms: Option<u64>,
    pub reused: Option<bool>,
    pub timeout: bool,
    pub status: Option<u16>,
}

// The root is public and normally returns 404. Never follow redirects or send
// application credentials. Only an observed, unchanged socket counts as reuse.
async fn sample(kernel: &Kernel) -> AirResult<Vec<Sample>> {
    let mut samples = Vec::with_capacity(8);
    for _ in 0..2 {
        let client = reqwest::Client::builder()
            .no_proxy()
            .proxy(kernel.diagnostic_proxy()?)
            .http1_only()
            .retry(reqwest::retry::never())
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(5))
            .build()
            .map_err(|_| "无法初始化稳定性测试")?;
        let mut last_socket = None;
        for _ in 0..4 {
            if !samples.is_empty() {
                tokio::time::sleep(Duration::from_millis(300)).await;
            }
            let start = Instant::now();
            let response = client.get(TARGET).send().await;
            let elapsed = start.elapsed().as_millis() as u64;
            let mut result = Sample { ms: None, reused: None, timeout: false, status: None };
            match response {
                Ok(mut response) => {
                    let socket = response.extensions().get::<HttpInfo>().map(HttpInfo::local_addr);
                    result.reused = socket.map(|addr| Some(addr) == last_socket);
                    last_socket = socket;
                    let code = response.status().as_u16();
                    result.status = Some(code);
                    // Drain small responses for keep-alive, with a bound on unexpected payloads.
                    let mut bytes = 0;
                    loop {
                        match response.chunk().await {
                            Ok(Some(chunk)) => {
                                bytes += chunk.len();
                                if bytes > 65536 { break; }
                            }
                            Ok(None) => {
                                if matches!(code, 200 | 404) { result.ms = Some(elapsed); }
                                break;
                            }
                            Err(e) => { result.timeout = e.is_timeout(); break; }
                        }
                    }
                }
                Err(e) => { result.timeout = e.is_timeout(); last_socket = None; }
            }
            samples.push(result);
        }
    }
    Ok(samples)
}

pub async fn compare_node(
    binary: &Path,
    runtime: &Path,
    nodes: &[Node],
    node: &Node,
    hosts: &Mapping,
    network: &NetworkSettings,
) -> AirResult<Vec<Sample>> {
    let configs = selected_node_configs(nodes, &node.id)?;
    if configs.iter().any(|c| matches!(c["type"].as_str(), None | Some("direct" | "reject"))) {
        return Err("请选择代理节点".into());
    }
    let mut kernel = Kernel::launch_diagnostic(
        binary, runtime, configs, hosts, Some(&node.kernel_name()), network,
        Kernel::probe_interface().as_deref(),
    ).await?;
    let result = sample(&kernel).await;
    kernel.stop().await?;
    result
}
