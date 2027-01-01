// Staged Pilot X uses its existing account-bound spec exchange, one-use ticket,
// product checks and chatUi.startSpec. Add the native dispatch only to that build.
// Refuse an incompatible source layout instead of silently shipping a broken handoff.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function installSpecDesktop(root) {
  function patch(file, edits) {
    const path = join(root, 'codex-companion', file);
    let code = readFileSync(path, 'utf8');
    for (const [before, after] of edits) {
      if (code.includes(after)) continue;
      if (code.split(before).length !== 2) throw Error('Incompatible Pilot X spec integration in ' + file);
      code = code.replace(before, () => after);
    }
    writeFileSync(path, code);
  }
  patch('server.mjs', [
    ['specWorkspace:2', 'specWorkspace:2,desktopSpec:!!activateDesktop'],
    ['const specTransfers=new Map();', 'const specTransfers=new Map(); let pendingDesktopSpec;'],
    ['const code=JSON.parse(body).code;', `const {code,desktop}=JSON.parse(body);
        if(desktop && (!activateDesktop || pendingDesktopSpec))return json(409,{error:'Pilot X is busy.'});`],
    ['return json(200,{ticket});', `if(desktop===true){
          if(pendingDesktopSpec || res.destroyed){specTransfers.delete(ticket);return json(409,{error:'Pilot X is busy.'});}
          const entry=specTransfers.get(ticket);
          entry.opened=true;
          pendingDesktopSpec=ticket;
          const accepted=await new Promise(resolve=>{
            const finish=ok=>{
              clearTimeout(timer);
              res.off('close',cancel);
              if(pendingDesktopSpec===ticket)pendingDesktopSpec=undefined;
              if(!ok)specTransfers.delete(ticket);
              resolve(ok);
            };
            const cancel=()=>finish(false);
            const timer=setTimeout(cancel,10000);
            entry.claimDesktop=()=>finish(true);
            res.once('close',cancel);
            activateDesktop();
          });
          return accepted ? json(200,{desktop:true}) : json(409,{error:'Pilot X did not accept the spec. Try again.'});
        }
        return json(200,{ticket});`],
    ['chatActive:!!chat.active', 'chatActive:!!chat.active,pendingDesktopSpec'],
    ['return json(200,{...entry.task,origin:entry.from,deliveryRef});',
     'entry.claimDesktop?.(); return json(200,{...entry.task,origin:entry.from,deliveryRef});'],
  ]);
  patch('public/app.js', [
    ['async function refreshAccount(){', 'let claimedSpec;\nasync function refreshAccount(){'],
    ['await applyAccount(state);\n}', `await applyAccount(state);
  const ticket=state.pendingDesktopSpec;
  if(ticket && ticket!==claimedSpec && state.accountRevision===accountRevision && chatUi && !state.chatActive){
    claimedSpec=ticket;
    const task=await api('/simeet/spec',{ticket});
    document.dispatchEvent(new Event('simeet-spec-start'));
    selectView('agent');
    document.body.setAttribute('data-spec-starting','');
    try {
      await chatUi.refresh();
      await chatUi.startSpec(task,verification);
    } finally { document.body.removeAttribute('data-spec-starting'); }
  }
}`],
  ]);
  patch('public/chat.js', [
    ["el('chat-panel').toggleAttribute('data-turn-active',active);",
     "el('chat-panel').toggleAttribute('data-turn-active',active);\n    document.body.toggleAttribute('data-spec-running',active && specScopes.has(selectedId));"],
  ]);
  // Keep the writing split separate from the user's normal Agent layout.
  // Existing keyboard, drag and visibility controls operate on the temporary layout.
  patch('public/workspace.js', [
    ['const layout={sessions:true,workspace:', 'let layout={sessions:true,workspace:'],
    ['const save=()=>{try{localStorage.setItem(key,JSON.stringify(layout));', `const normalLayout=layout;
  const writingLayout={sessions:true,workspace:true,left:0,right:0};
  if(document.body.hasAttribute('data-simeet-wizard')) layout=writingLayout;
  const inWriting=()=>layout===writingLayout;
  new MutationObserver(()=>{
    layout=document.body.hasAttribute('data-simeet-wizard') ? writingLayout : normalLayout;
    render();
  }).observe(document.body,{attributes:true,attributeFilter:['data-simeet-wizard']});
  const save=()=>{if(inWriting())return;try{localStorage.setItem(key,JSON.stringify(layout));`],
    ['const leftMax=Math.max(220,width-360-', 'const leftMin=inWriting()?180:220;\n    const leftMax=Math.max(leftMin,width-360-'],
    ['Math.max(220,layout.left)', 'Math.max(leftMin,layout.left || Math.round((width-12)*.2))'],
    ['Math.round(width*.45)', 'Math.round(inWriting()?(width-12)*.5:width*.45)'],
    ['min:i?320:220,max:i?', 'min:i?320:leftMin,max:i?'],
    ['layout[name]=i?0:272;render()', 'layout[name]=i||inWriting()?0:272;render()'],
  ]);
}
