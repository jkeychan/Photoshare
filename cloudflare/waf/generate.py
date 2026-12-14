"""Generate Cloudflare WAF custom-rule expressions for the Worker (ported from nginx/*.rules).

Free plan limits: 5 custom rules, 4096 characters per expression, no regex.
Run `python3 generate.py <site hostname>`, then paste each generated *.txt into
Security rules > Custom rules > Edit expression. The *.txt files are gitignored
because the path rule names the site.
"""

import sys
from pathlib import Path

MAX_EXPRESSION = 4096
UA = "lower(http.user_agent)"
PATH = "http.request.uri.path"
LPATH = f"lower({PATH})"

# Scanners, pentest tools, HTTP libraries and exploit-sweep UAs. Skipped for verified bots
# and LinkedInBot (its UA contains "Apache-HttpClient").
TOOLS = [
    "sqlmap",
    "nikto",
    "nmap",
    "masscan",
    "zmap",
    "zgrab",
    "nuclei",
    "metasploit",
    "wpscan",
    "acunetix",
    "openvas",
    "nessus",
    "qualys",
    "havij",
    "w3af",
    "hydra",
    "burp",
    "pangolin",
    "paros",
    "zap",
    "dirbuster",
    "ffuf",
    "gobuster",
    "feroxbuster",
    "whatweb",
    "httpx",
    "arachni",
    "headlesschrome",
    "perl",
    "python",
    "go-http",
    "axios",
    "wget",
    "curl",
    "java/",
    "apache-httpclient",
    "okhttp",
    "scrapy",
    "postmanruntime",
    "insomnia",
    "node-fetch",
    "fasthttp",
    "libredtail",
    "winrm",
    "cffinder",
    "r00ts3c",
    "qihu",
    "custom-asynchttpclient",
    "cve-20",
    "(zz;",
    "globalprotect",
    "anyconnect",
    "sslvpn-client",
    "what-vpn",
    "fuzz faster u fool",
    "hello, world",
    "hello world",
]

# Recon services, AI crawlers and agentic attack frameworks (ARTEX and relatives).
# Blocked even when Cloudflare verifies the bot.
RECON = [
    "censysinspect",
    "expanse",
    "ssh",
    "ipip",
    "pdrlabs",
    "internetmeasurement",
    "shodan",
    "l9explore",
    "leakix",
    "l9tcpid",
    "mrtscan",
    "paloaltonetworks",
    "keydrop",
    "getodin",
    "beyondmemory",
    "cyberconvoy",
    "visionheight",
    "crusader",
    "infrawatch",
    "unifiedpaths",
    "pathscan",
    "probethenet",
    "securityresearch",
    "reverse-proxies-measurements",
    "forestengine",
    "flowiq",
    "silovik",
    "host-probe",
    "cms-checker",
    "rawgrab",
    "tttx.net",
    "rootevidence",
    "nextscan",
    "openbash",
    "netcraft",
    "assetnote",
    "aiscan",
    "vuln-audit",
    "netscan-research",
    "xmco",
    "anthropic-ai",
    "chatgpt",
    "meta-externalagent",
    "meta-externalfetcher",
    "cohere-ai",
    "omgili",
    "claude-user",
    "claude-web",
    "perplexity-user",
    "mistralai-user",
    "xai-grok",
    "hunyuan",
    "googleother",
    "wordpress",
    "artex",
    "scopeweaver",
    "spa-api-recon",
    "reconprobe",
    "norma/",
    "azure-toolkit/",
    "hexstrike",
    "cyberstrikeai",
]

GENERIC = ["bot", "crawler", "spider", "scanner"]
# Link-preview fetchers (iMessage sends "facebookexternalhit ... Twitterbot") and Cubot phones.
GENERIC_ALLOW = [
    "cubot",
    "facebookexternalhit",
    "facebot",
    "twitterbot",
    "slackbot",
    "discordbot",
    "linkedinbot",
    "telegrambot",
    "applebot",
    "whatsapp",
]

# Every path the Worker serves; anything else on the site's hostname is blocked.
ALLOWED_EXACT = ["/", "/logout", "/downloads/"]
ALLOWED_PREFIXES = [
    "/directory/",
    "/download/",
    "/thumb/",
    "/static/",
    "/.well-known/acme-challenge/",
    "/cdn-cgi/",
]
# Blocked even under an allowed prefix.
BAD_PATH_TOKENS = [
    "/.env",
    "/.git",
    "/.aws",
    "/.ssh",
    "/.svn",
    "/.ht",
    "/.ds_store",
    "/.vscode",
    "/wp-",
    "wp-includes",
    "xmlrpc",
    "/cgi-bin",
    "/vendor/phpunit",
    "eval-stdin",
    "pearcmd",
    "invokefunction",
    "/actuator",
    "/_ignition",
    "/_profiler",
    "/autodiscover",
    "/owa/",
    "/ecp/",
    "/geoserver",
    "/remote/login",
    "/global-protect",
    "/containers/json",
    "/openapi/v2",
    "docker-compose",
    "config.json",
]
# ARTEX probe markers in path or query; the last is a lowercased alg:none JWT prefix.
URI_MARKERS = [
    "zzz-nonexistent",
    "zzz_nonexistent",
    "notexist-xyz",
    "notvalidb64",
    "eyjhbgcioijub25lin0",
]


def any_contains(field: str, terms: list[str]) -> str:
    return " or ".join(f'{field} contains "{t}"' for t in terms)


def build(host: str) -> dict[str, str]:
    allowed = " or ".join(
        [f'{PATH} eq "{p}"' for p in ALLOWED_EXACT]
        + [f'starts_with({PATH}, "{p}")' for p in ALLOWED_PREFIXES]
    )
    return {
        "1-ua-tools": (
            f'(http.user_agent eq "") or (({UA} eq "0day" or {any_contains(UA, TOOLS)}) '
            f'and not cf.client.bot and not {UA} contains "linkedinbot")'
        ),
        "2-ua-recon-ai-generic": (
            f"{any_contains(UA, RECON)} or (({any_contains(UA, GENERIC)}) "
            f"and not cf.client.bot and not ({any_contains(UA, GENERIC_ALLOW)}))"
        ),
        "3-paths": (
            f'http.host eq "{host}" and (not ({allowed}) '
            f'or ends_with({LPATH}, ".php") or {any_contains(LPATH, BAD_PATH_TOKENS)} '
            f"or {any_contains('lower(http.request.uri)', URI_MARKERS)} "
            f'or len(http.request.headers["x-artx-key"]) > 0 '
            f'or not http.request.method in {{"GET" "HEAD" "POST"}})'
        ),
    }


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: generate.py <site hostname>")
    out = Path(__file__).parent
    for name, expr in build(sys.argv[1]).items():
        assert len(expr) < MAX_EXPRESSION, f"{name} is {len(expr)} chars"
        (out / f"{name}.txt").write_text(expr)
        print(f"{name}: {len(expr)} chars")
