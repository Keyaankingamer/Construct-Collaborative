#!/usr/bin/env bash
# DEV (Windows, Git Bash): like e2e-two-apps.sh, but Bob joins with Alice's INVITE CODE (direct WebRTC
# connection through the public relays, D65) instead of her address. Alice = testA on CDP 9223 hosting with
# guests allowed, Bob = testB on 9224 joining 127.0.0.1), create a new project in both, and leave
# both live on "Layout 1". Then drive them with tools/cdp.mjs. Build first: npm run build && cargo build.
set -u
cd "$(dirname "$0")/.."
export PATH="/c/Program Files/nodejs:$PATH"
EXE=./app/src-tauri/target/debug/construct-collab.exe
taskkill //F //IM construct-collab.exe >/dev/null 2>&1
(CC_PROFILE=testA CC_ALLOW_GUESTS=1 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223 $EXE >/dev/null 2>&1 &)
(CC_PROFILE=testB WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9224 $EXE >/dev/null 2>&1 &)
cdp() { timeout 60 node tools/cdp.mjs "$@"; }
for _ in $(seq 1 30); do cdp 9223 list >/dev/null 2>&1 && cdp 9224 list >/dev/null 2>&1 && break; sleep 1; done
sleep 2
cdp 9223 eval tauri.localhost "(document.getElementById('tab-host').click(), document.getElementById('h-go').click(), 1)" >/dev/null
sleep 3
CODE=$(cdp 9223 eval tauri.localhost "document.getElementById('hl-code').textContent" | tr -d '"'); echo "invite code: $CODE"
cdp 9224 eval tauri.localhost "(document.getElementById('j-addr').value='$CODE', document.getElementById('j-go').click(), 1)" >/dev/null
for _ in $(seq 1 40); do cdp 9224 list 2>/dev/null | grep -q editor.construct && break; sleep 1; done
NEWP="(async()=>{for(let i=0;i<80&&!(window.__constructCollab?.client.status==='live'&&document.querySelector('a.createnew'));i++) await new Promise(r=>setTimeout(r,500)); for (const d of document.querySelectorAll('dialog[open]')) [...d.querySelectorAll('*')].find(e=>/no thanks|^cancel\$/i.test(e.textContent.trim())&&e.children.length===0)?.click(); await new Promise(r=>setTimeout(r,500)); document.querySelector('a.createnew')?.click(); await new Promise(r=>setTimeout(r,1500)); [...document.querySelectorAll('#newProjectDialog button')].find(b=>b.textContent.trim()==='Create')?.click(); for(let i=0;i<30 && !document.querySelector('.layoutScrollContainer');i++) await new Promise(r=>setTimeout(r,500)); await new Promise(r=>setTimeout(r,1500)); return window.__constructCollab.client.status+' '+document.querySelector('ui-tabbar.main-tabs ui-tab[active]')?.title.split('\\n')[0]})()"
echo "Alice: $(cdp 9223 eval editor.construct "$NEWP")"
echo "Bob:   $(cdp 9224 eval editor.construct "$NEWP")"
