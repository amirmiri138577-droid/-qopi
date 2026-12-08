// Railway exit node: Xray (VLESS+WS) behind Railway's HTTPS domain + admin panel
const http=require('http'),net=require('net'),fs=require('fs'),path=require('path'),crypto=require('crypto'),{spawn}=require('child_process');
const PORT=+process.env.PORT||8080,XP=+process.env.XRAY_PORT||10000,DATA=process.env.DATA_DIR||'/app/data';
const AU=process.env.ADMIN_USER||'admin';let AP=process.env.ADMIN_PASS;
if(!AP){AP=crypto.randomBytes(9).toString('base64url');console.log('ADMIN_PASS (random, set ADMIN_PASS to keep it):',AP)}
const SECRET=process.env.SESSION_SECRET||crypto.createHash('sha256').update('s:'+AU+AP).digest('hex');
const rnd=()=>'/'+crypto.randomBytes(6).toString('hex');
fs.mkdirSync(DATA,{recursive:true});const SF=path.join(DATA,'state.json');
let S;try{S=JSON.parse(fs.readFileSync(SF))}catch{S={path:rnd(),clients:[{id:crypto.randomUUID(),name:'main'}]}}
const save=()=>fs.writeFileSync(SF,JSON.stringify(S));save();
const PANEL=fs.readFileSync(path.join(__dirname,'panel.html'),'utf8');

// ---- Xray process ----
let xr=null,xStart=0,logs=[];
const log=b=>String(b).split('\n').filter(Boolean).forEach(l=>{logs.push(new Date().toISOString().slice(11,19)+' '+l);if(logs.length>120)logs.shift()});
function startX(){if(xr)return;const cf=path.join(DATA,'xray.json');
 fs.writeFileSync(cf,JSON.stringify({log:{loglevel:'warning'},inbounds:[{listen:'127.0.0.1',port:XP,protocol:'vless',settings:{clients:S.clients.map(c=>({id:c.id})),decryption:'none'},streamSettings:{network:'ws',wsSettings:{path:S.path}}}],outbounds:[{protocol:'freedom',tag:'direct'}]}));
 const me=xr=spawn('xray',['run','-c',cf]);xStart=Date.now();
 me.stdout.on('data',log);me.stderr.on('data',log);
 me.on('exit',c=>{log('xray exited: '+c);if(xr===me){xr=null;setTimeout(startX,2000)}});
 me.on('error',e=>{log('xray error: '+e.message);if(xr===me){xr=null;setTimeout(startX,5000)}})}
function restartX(){const o=xr;xr=null;if(o)o.kill();setTimeout(startX,500)}
startX();

// ---- auth ----
const sign=v=>crypto.createHmac('sha256',SECRET).update(v).digest('base64url');
const h=s=>crypto.createHash('sha256').update(String(s)).digest();
const eq=(a,b)=>crypto.timingSafeEqual(h(a),h(b));
const authed=req=>{const m=/(?:^|; )sid=([^;]+)/.exec(req.headers.cookie||'');if(!m)return false;const[e,s]=m[1].split('.');return !!s&&+e>Date.now()&&eq(s,sign(e))};
const fails={};

// ---- helpers ----
const json=(res,c,o,hd={})=>{res.writeHead(c,{'content-type':'application/json',...hd});res.end(JSON.stringify(o))};
const body=req=>new Promise(r=>{let b='';req.on('data',d=>{b+=d;if(b.length>1e5)req.destroy()});req.on('end',()=>{try{r(JSON.parse(b||'{}'))}catch{r({})}})});
const host=req=>process.env.PUBLIC_HOST||String(req.headers['x-forwarded-host']||req.headers.host||'').split(',')[0];
let act=0,up=0,down=0;

http.createServer(async(req,res)=>{
 const u=new URL(req.url,'http://x'),p=u.pathname,ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress||'').split(',')[0].trim();
 if(p==='/health')return res.end('ok');
 if(req.method==='GET'&&p==='/'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return res.end(PANEL)}
 if(!p.startsWith('/api/')){res.writeHead(404);return res.end('Not found')}
 if(p==='/api/login'&&req.method==='POST'){
  const f=fails[ip]||{n:0,t:Date.now()};if(Date.now()-f.t>6e4){f.n=0;f.t=Date.now()}
  if(f.n>=5)return json(res,429,{error:'تلاش زیاد؛ یک دقیقه صبر کنید'});
  const b=await body(req);
  if(eq(b.user||'',AU)&&eq(b.pass||'',AP)){delete fails[ip];const e=Date.now()+7*864e5;
   return json(res,200,{ok:1},{'set-cookie':`sid=${e}.${sign(''+e)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800`})}
  f.n++;fails[ip]=f;return json(res,401,{error:'نام کاربری یا رمز اشتباه است'})}
 if(p==='/api/logout')return json(res,200,{ok:1},{'set-cookie':'sid=; Max-Age=0; Path=/'});
 if(!authed(req))return json(res,401,{error:'auth'});
 if(req.method!=='GET'&&req.headers['x-req']!=='1')return json(res,403,{error:'bad request'});
 if(p==='/api/status')return json(res,200,{running:!!xr,uptime:xr?Date.now()-xStart:0,act,up,down,path:S.path,host:host(req),clients:S.clients,logs});
 if(p==='/api/test'){
  const r={xray:await new Promise(ok=>{const s=net.connect(XP,'127.0.0.1',()=>{s.destroy();ok(true)});s.on('error',()=>ok(false))})};
  try{const j=await(await fetch('http://ip-api.com/json/?fields=query,country,regionName,city,isp',{signal:AbortSignal.timeout(8000)})).json();Object.assign(r,{ip:j.query,country:j.country,region:j.regionName,city:j.city,isp:j.isp})}catch{r.err='دریافت آی‌پی خروجی ناموفق بود'}
  return json(res,200,r)}
 if(p==='/api/outbound'){const c=S.clients.find(x=>x.id===u.searchParams.get('id'));if(!c)return json(res,404,{error:'not found'});const H=host(req);
  return json(res,200,{outbound:{tag:'railway-exit',protocol:'vless',settings:{vnext:[{address:H,port:443,users:[{id:c.id,encryption:'none'}]}]},streamSettings:{network:'ws',security:'tls',tlsSettings:{serverName:H},wsSettings:{path:S.path,headers:{Host:H}}}}})}
 if(p==='/api/clients'&&req.method==='POST'){const b=await body(req);S.clients.push({id:crypto.randomUUID(),name:String(b.name||'user').slice(0,30)});save();restartX();return json(res,200,{ok:1})}
 if(p==='/api/clients'&&req.method==='DELETE'){if(S.clients.length<2)return json(res,400,{error:'حداقل یک کلاینت لازم است'});S.clients=S.clients.filter(c=>c.id!==u.searchParams.get('id'));save();restartX();return json(res,200,{ok:1})}
 if(p==='/api/path'&&req.method==='POST'){S.path=rnd();save();restartX();return json(res,200,{ok:1})}
 if(p==='/api/restart'&&req.method==='POST'){restartX();return json(res,200,{ok:1})}
 json(res,404,{error:'not found'})
}).on('upgrade',(req,sock,head)=>{
 if(String(req.url).split('?')[0]!==S.path||!xr)return sock.destroy();
 const x=net.connect(XP,'127.0.0.1');act++;let done=false;
 const end=()=>{if(done)return;done=true;act--;sock.destroy();x.destroy()};
 x.on('connect',()=>{let raw=`${req.method} ${req.url} HTTP/1.1\r\n`;for(let i=0;i<req.rawHeaders.length;i+=2)raw+=`${req.rawHeaders[i]}: ${req.rawHeaders[i+1]}\r\n`;
  x.write(raw+'\r\n');if(head&&head.length)x.write(head);
  sock.on('data',d=>up+=d.length);x.on('data',d=>down+=d.length);sock.pipe(x);x.pipe(sock)});
 sock.on('error',end);x.on('error',end);sock.on('close',end);x.on('close',end);sock.setKeepAlive(true,30000)
}).listen(PORT,()=>console.log('panel on :'+PORT));
