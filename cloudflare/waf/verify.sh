#!/usr/bin/env bash
# Usage: verify.sh <site hostname>
# Expect: scanners/paths -> 403; browsers + preview bots on allowed paths -> 200 (login page) or 302.
H=https://${1:?usage: verify.sh <site hostname>}
CHROME='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
t() { printf '%-4s %-55s %s\n' "$(curl -s -o /dev/null -w '%{http_code}' -A "$2" "$H$3")" "$1" "$3"; }
echo "== UAs on / (expect 403)"
t sqlmap 'sqlmap/1.8#stable (https://sqlmap.org)' /
t wpscan 'WPScan v3.8.25 (https://wpscan.com/wordpress-security-scanner)' /
t nuclei 'Nuclei - Open-source project (github.com/projectdiscovery/nuclei)' /
t zgrab 'Mozilla/5.0 zgrab/0.x' /
t go-http 'Go-http-client/1.1' /
t python-requests 'python-requests/2.32.3' /
t curl 'curl/8.7.1' /
t empty-UA '' /
t spoofed-googlebot 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' /
echo "== paths with Chrome UA (expect 403)"
for p in /wp-includes/wlwmanifest.xml //cms/wp-includes/wlwmanifest.xml /wp1/ /shop/ /xmlrpc.php /index.php /.env /.git/config /cgi-bin/test; do t chrome "$CHROME" "$p"; done
printf '%-4s %-55s %s\n' "$(curl -s -o /dev/null -w '%{http_code}' -X PUT -A "$CHROME" "$H/")" "chrome PUT" /
echo "== should pass (expect 200 on /, 302 on authed paths)"
t chrome "$CHROME" /
t chrome "$CHROME" /static/css/styles.css
t chrome "$CHROME" /directory/Folder-1/
t safari-ios 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1' /
t imessage 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0' /
t slackbot 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)' /
t discordbot 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)' /
t twitterbot 'Twitterbot/1.0' /
t facebook 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)' /
t linkedin 'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)' /
echo "== ARTEX (expect 403)"
t artex-ua 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ARTeX-authorized-pentest' /
t artex-ua 'artex-verify/1.0' /
t norma 'norma/0.4' /
t scopeweaver 'scopeweaver' /
t chrome-alg-none "$CHROME" '/?jwt=eyJhbGciOiJub25lIn0.e30.'
t chrome-canary "$CHROME" '/static/zzz-nonexistent-xyz123'
printf '%-4s %-55s %s\n' "$(curl -s -o /dev/null -w '%{http_code}' -H 'X-ARTX-KEY: x' -A "$CHROME" "$H/")" "chrome + X-ARTX-KEY" /
