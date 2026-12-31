import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
const edge=process.env.NEHLI_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'nehli-capture-'));
const browser=spawn(edge,['--headless','--disable-gpu','--hide-scrollbars','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let socket;
try {
  let port;
  for(let i=0;i<100;i++) {
    try {port=Number((await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]); if(port) break;} catch {}
    await sleep(200);
  }
  if(!port) throw new Error('El navegador no inició.');
  const endpoint='http://127.0.0.1:'+port;
  const target=await (await fetch(endpoint+'/json/new?about:blank',{method:'PUT'})).json();
  socket=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  let id=0; const pending=new Map();
  socket.onmessage=event=>{const message=JSON.parse(event.data);const p=pending.get(message.id);if(p){pending.delete(message.id); message.error?p.reject(message.error):p.resolve(message.result);}};
  const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}));});
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  const pages=[['biblioteca','browser','Biblioteca'],['musica','musica','Música'],['anime','anime/explorar','Explorar anime'],['cine','cine-y-series/descubrir','Explorar cine y series'],['television','iptv','TV en directo']];
  for(const [name,route,heading] of pages) {
    await send('Page.navigate',{url:(process.env.NEHLI_DEMO_URL || 'http://127.0.0.1:4178')+'/nehli/'+route});
    let ready=false;
    for(let i=0;i<60;i++) {
      await sleep(250);
      const result=await send('Runtime.evaluate',{expression:'document.body?.innerText || ""',returnByValue:true});
      if(result.result?.value?.includes(heading)) {ready=true;break;}
    }
    if(!ready) throw new Error('No se pudo cargar '+route);
    await sleep(1800);
    await send('Runtime.evaluate',{expression:'window.scrollTo({top:0,left:0,behavior:"instant"})'});
    await sleep(350);
    const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    await fs.writeFile(path.join(here,name+'.png'),Buffer.from(shot.data,'base64'));
    console.log(name+'.png');
  }
} finally {
  socket?.close(); browser.kill();
  await sleep(700);
  await fs.rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:300}).catch(()=>{});
}
