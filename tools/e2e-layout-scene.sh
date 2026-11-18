#!/usr/bin/env bash
# DEV: after tools/e2e-two-apps.sh, build a layout test scene on Alice (9223) with real input and get
# it to Bob (9224) through project sharing:
#  - Alice: Insert New Object → "Construct Collab", then "Text" placed at screen (900,400);
#  - waits until Alice's app has re-shared the project (structure changed);
#  - Bob accepts the offer and opens Alice's project.
set -u
cd "$(dirname "$0")/.."
export PATH="/c/Program Files/nodejs:$PATH"
cdp() { timeout 60 node tools/cdp.mjs "$@"; }
insert() {
  cdp 9223 dblxy editor.construct "900,400" >/dev/null; sleep 1.5
  cdp 9223 eval editor.construct "(async()=>{const d=document.querySelector('#createNewObjectTypeDialog'); const i=d.querySelector('input'); i.focus(); i.value='$1'; i.dispatchEvent(new Event('input',{bubbles:true})); await new Promise(r=>setTimeout(r,600)); const it=[...d.querySelectorAll('ui-iconviewitem')].filter(e=>e.offsetParent!==null).find(e=>e.querySelector('.iconViewItemText')?.textContent.trim()==='$1'); it?.setAttribute('data-e2e','item'); return 1})()" >/dev/null
  cdp 9223 click editor.construct "[data-e2e=item]" >/dev/null; sleep 0.4
  cdp 9223 eval editor.construct "(document.querySelector('[data-e2e=item]')?.removeAttribute('data-e2e'), [...document.querySelectorAll('#createNewObjectTypeDialog button')].find(b=>b.textContent.trim()==='Insert').setAttribute('data-e2e','insert'), 1)" >/dev/null
  cdp 9223 click editor.construct "[data-e2e=insert]" >/dev/null; sleep 1.5
  cdp 9223 eval editor.construct "(document.querySelector('[data-e2e=insert]')?.removeAttribute('data-e2e'), 1)" >/dev/null
}
insert "Construct Collab"
insert "Text"
cdp 9223 clickxy editor.construct "900,400" >/dev/null; sleep 1
# wait for Alice's app to share the project with the Text in it (its share comes after the insert)
T0=$(cdp 9223 eval editor.construct "Date.now()")
echo "Alice: $(cdp 9223 eval editor.construct "(async()=>{for(let i=0;i<60;i++){ const p=window.__constructCollab.client.project; if(p && p.at > $T0 && !document.querySelector('.cc-banner')?.textContent.includes('Sharing')) return 'shared '+p.size+' bytes'; await new Promise(r=>setTimeout(r,1000)); } return 'not re-shared'})()")"
# Bob: accept the latest offer
cdp 9224 eval editor.construct "(async()=>{for(let i=0;i<30;i++){ const b=[...document.querySelectorAll('.cc-card button')].find(b=>/download|update/i.test(b.textContent)); if(b && window.__constructCollab.client.project?.at > $T0){ b.click(); break;} await new Promise(r=>setTimeout(r,500)); } for(let i=0;i<80;i++){ await new Promise(r=>setTimeout(r,500)); if(!document.querySelector('.cc-card') && window.__constructCollabSDK?.project) break;} await new Promise(r=>setTimeout(r,1500)); const sdk=window.__constructCollabSDK; return 'Bob: '+JSON.stringify({sdk: !!sdk?.project, texts: sdk?.project.GetObjectTypeByName('Text')?.GetAllInstances().map(i=>[i.GetUID(), Math.round(i.GetX()), Math.round(i.GetY())]), card: document.querySelector('.cc-card')?.innerText.slice(0,80)})})()"
