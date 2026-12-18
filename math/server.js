'use strict';
/* Math · Fase 2 — Servidor autoritativo (Node ≥18). Uso: npm install && npm start → http://localhost:3000
   El servidor decide cuándo hay ejercicio, cuenta el tiempo, valida respuestas y calcula energía y puntaje. */
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto');
const {WebSocketServer}=require('ws');
const PORT=+process.env.PORT||3000,MAX=30,TILE=32,SA_N=5,PUB=path.join(__dirname,'public');
const DATA=JSON.parse(fs.readFileSync(path.join(__dirname,'data','questions.json'),'utf8')).questions;
const AXES=['num','alg','geo','est','cal'],UIS=['','sky','night','stardew','switch','ds'];
// Mapa compartido con el cliente (public/MapManager.js): compuertas = ejercicios físicos (tope 30), zonas, calor y Soft-Gating
const MM=require('./public/MapManager.js'),WORLD=MM.build();
const EX=WORLD.gates.slice(0,30).map(g=>({x:g.c*TILE,y:g.y1*TILE,level:g.level,sp:g.sp}));
const START=WORLD.spawn,rooms=new Map(),QUOTA=Math.min(MM.QUOTA,EX.length);
const zoneOf=p=>MM.zoneAt((p.x+10)/TILE|0,(p.y+14)/TILE|0);   // zona según el centro del jugador

/* ---------- Utilidades ---------- */
const send=(ws,m)=>{if(ws.readyState===1)ws.send(JSON.stringify(m))};
const bcast=(r,m)=>r.players.forEach(p=>send(p.ws,m));
const ci=(v,n)=>Math.abs(+v|0)%n;
const clean=s=>String(s||'').replace(/[<>&"'`]/g,'').trim().slice(0,14);
const L=l=>({c:ci(l&&l.c,6),a:ci(l&&l.a,4)}),UI=u=>UIS.includes(u)?u:'';
const pubP=p=>({id:p.id,name:p.name,look:p.look,ui:p.ui,x:p.x,y:p.y});
const lan=()=>Object.values(os.networkInterfaces()).flat().filter(i=>i&&(i.family==='IPv4'||i.family===4)&&!i.internal).map(i=>`http://${i.address}:${PORT}`);
const mkPin=()=>{let p;do p=String(100000+crypto.randomInt(900000));while(rooms.has(p));return p};
// El cliente nunca recibe la respuesta correcta ni la explicación hasta que se resuelve
const pub=(q,x)=>Object.assign({t:'q',qid:q.id,axis:q.axis,kind:q.kind,level:q.level,prompt:q.prompt,options:q.options,media:q.media||null,time:q.time},x);

/* ---------- TriviaEngine: General · Temática · Multimedia · Unificado ---------- */
class Deck{
 constructor(cfg){this.cfg=cfg;this.used=new Set();this.n=0}
 next(level){
  let mode=this.cfg.ti;                                   // 0 general · 1 temática · 2 multimedia · 3 unificado · 4 personalizada (→ general por ahora)
  if(mode===3)mode=[0,1,2][this.n++%3];                   // Unificado: máquina de estados que alterna formatos
  let pool=DATA,f;
  if(mode===1&&(f=pool.filter(q=>q.axis===AXES[this.cfg.ax])).length)pool=f;
  if(mode===2&&(f=pool.filter(q=>q.media)).length)pool=f;
  const tiers=level==null?[pool]:[pool.filter(q=>q.level===level),pool.filter(q=>q.level<=level),pool];
  const c=tiers.find(a=>a.length);
  let fresh=c.filter(q=>!this.used.has(q.id));
  if(!fresh.length){c.forEach(q=>this.used.delete(q.id));fresh=c}
  const q=fresh[Math.random()*fresh.length|0];this.used.add(q.id);return q}}

/* ---------- Fase 1: exploración (recolección y economía) ---------- */
function answerEx(r,p,i){
 const a=p.q;if(!a||a.mode!=='ex')return;clearTimeout(p.qt);p.q=null;
 const ok=(Date.now()-a.t0)/1000<=a.q.time+.4&&i===a.q.answer;
 if(ok){p.solved.add(a.ex);p.sp=EX[a.ex].sp;send(p.ws,{t:'res',ok:true,ex:a.ex,explain:a.q.explain,en:p.en});checkQuota(r);return}
 p.en-=a.q.energy;p.frozen=Date.now()+6000;                // fallar congela la regeneración 6 s
 const knock=p.en<=0;if(knock){p.en=45;toSafe(p)}                      // sin energía: knockback suave, nunca game over
 send(p.ws,{t:'res',ok:false,ex:a.ex,right:a.q.answer,explain:a.q.explain,en:p.en,knock,frozen:6})}
function checkQuota(r){
 if(r.phase!=='explore'||!r.players.size)return;
 if([...r.players.values()].every(p=>p.solved.size>=QUOTA)){   // cuota cumplida → se congela la exploración
  r.phase='freeze';bcast(r,{t:'phase',phase:'freeze'});setTimeout(()=>startSA(r),4000)}}

/* ---------- Fase 2: Score Attack simultáneo ---------- */
function startSA(r){if(!rooms.has(r.pin)||!r.players.size)return;r.phase='score';r.i=0;nextSA(r)}
function nextSA(r){
 if(!r.players.size)return;
 if(r.i>=SA_N){r.phase='end';return bcast(r,{t:'rank',list:ranking(r)})}
 const q=r.deck.next(null);r.q=q;r.t0=Date.now();r.got=new Set();
 bcast(r,pub(q,{mode:'sa',n:r.i+1,of:SA_N}));r.tm=setTimeout(()=>closeSA(r),q.time*1000+400)}
function answerSA(r,p,i){
 const q=r.q;if(r.phase!=='score'||!q||r.got.has(p.id))return;
 const el=(Date.now()-r.t0)/1000;if(el>q.time+.4)return;
 r.got.add(p.id);const ok=i===q.answer;let pts=0;
 if(ok){pts=Math.round(q.base*Math.max(0,(q.time-el)/q.time));p.score+=pts}   // puntos += base * (tiempo_restante / tiempo_total)
 send(p.ws,{t:'res',mode:'sa',ok,pts,score:p.score});
 if(r.got.size>=r.players.size)closeSA(r)}
function closeSA(r){
 clearTimeout(r.tm);const q=r.q;if(!q)return;r.q=null;r.i++;
 bcast(r,{t:'sares',right:q.answer,explain:q.explain});setTimeout(()=>nextSA(r),2500)}
const ranking=r=>[...r.players.values()].sort((a,b)=>b.score-a.score).map((p,i)=>({pos:i+1,name:p.name,look:p.look,score:p.score}));
function lobbyUpdate(r){bcast(r,{t:'lobby',pin:r.pin,host:r.host,cfg:r.cfg,players:[...r.players.values()].map(pubP)})}

/* ---------- HTTP estático (public/) ---------- */
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json'};
const srv=http.createServer((req,res)=>{
 let u=decodeURIComponent(req.url.split('?')[0]);if(u==='/')u='/index.html';
 const f=path.join(PUB,u);if(!f.startsWith(PUB+path.sep)){res.writeHead(403);return res.end()}
 fs.readFile(f,(e,b)=>{if(e){res.writeHead(404);return res.end('404')}
  res.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream','Cache-Control':'no-store'});res.end(b)})});

/* ---------- WebSockets: salas de hasta 30 jugadores ---------- */
const wss=new WebSocketServer({server:srv,maxPayload:4096});
wss.on('connection',ws=>{
 let me=null,room=null,cnt=0;const iv=setInterval(()=>cnt=0,1000);
 ws.on('message',raw=>{
  if(++cnt>90)return;                                        // límite de mensajes por segundo
  let m;try{m=JSON.parse(raw)}catch{return}
  if(!m||typeof m.t!=='string')return;
  if(m.t==='create'||m.t==='join'){
   if(me)return;let r=null;
   if(m.t==='join'){r=rooms.get(String(m.pin));if(!r)return send(ws,{t:'err',m:'PIN no encontrado'})}
   else{r={pin:mkPin(),players:new Map(),cfg:{mi:0,ti:0,ax:0},phase:'lobby',host:null,deck:null};rooms.set(r.pin,r)}
   if(r.phase!=='lobby')return send(ws,{t:'err',m:'La partida ya comenzó'});
   if(r.players.size>=MAX)return send(ws,{t:'err',m:'Sala llena (30/30)'});
   me={id:crypto.randomUUID().slice(0,8),ws,name:clean(m.name)||'Jugador',look:L(m.look),ui:UI(m.ui),x:START.x,y:START.y,face:1,gl:0,t:Date.now(),
       en:100,frozen:0,solved:new Set(),score:0,q:null,sp:START};
   room=r;r.players.set(me.id,me);if(!r.host)r.host=me.id;
   send(ws,{t:'joined',id:me.id,pin:r.pin,urls:lan()});return lobbyUpdate(r)}
  if(!me)return;const r=room;
  switch(m.t){
   case 'cfg':if(r.host===me.id&&r.phase==='lobby'){r.cfg={mi:ci(m.mi,3),ti:ci(m.ti,5),ax:ci(m.ax,5)};lobbyUpdate(r)}break;
   case 'look':me.look=L(m.look);me.ui=UI(m.ui);r.phase==='lobby'?lobbyUpdate(r):bcast(r,{t:'prof',id:me.id,look:me.look,ui:me.ui});break;
   case 'start':if(r.host===me.id&&r.phase==='lobby'){r.phase='explore';r.deck=new Deck(r.cfg);
    bcast(r,{t:'phase',phase:'explore',players:[...r.players.values()].map(pubP)})}break;
   case 'pos':{if(r.phase!=='explore'&&r.phase!=='freeze')break;
    const x=+m.x,y=+m.y,now=Date.now(),dt=Math.min(1,(now-me.t)/1000);
    if(!isFinite(x)||!isFinite(y)||x<0||x>MM.W*TILE||y<-300||y>(MM.H+4)*TILE)break;
    if(Math.hypot(x-me.x,y-me.y)>900*dt+64){send(ws,{t:'fix',x:me.x,y:me.y});break}   // validación anti-teletransporte
    me.x=x;me.y=y;me.t=now;me.face=m.f>0?1:-1;me.gl=m.g?1:0;break}
   case 'rs':me.x=me.sp.x;me.y=me.sp.y;me.t=Date.now();send(ws,{t:'fix',x:me.x,y:me.y});break;   // reinicio: siempre al checkpoint del servidor
   case 'ask':{const i=m.ex|0,ex=EX[i];
    if(r.phase!=='explore'||me.q||!ex||me.solved.has(i)||Math.abs(me.x-ex.x)>8*TILE||Math.abs(me.y-ex.y)>12*TILE)return send(ws,{t:'res',deny:1});
    const q=r.deck.next(ex.level);me.q={q,ex:i,t0:Date.now(),mode:'ex'};
    me.qt=setTimeout(()=>answerEx(r,me,-1),q.time*1000+400);send(ws,pub(q,{ex:i,mode:'ex'}));break}
   case 'jmp':if(r.phase==='explore')addEn(r,me,-(MM.DRAIN[zoneOf(me).color].jump||0));break;   // costo de salto por zona
   case 'ans':{const i=m.i|0;if(r.phase==='explore')answerEx(r,me,i);else if(r.phase==='score')answerSA(r,me,i);break}
  }});
 ws.on('close',()=>{clearInterval(iv);if(!me)return;clearTimeout(me.qt);const r=room;r.players.delete(me.id);
  if(!r.players.size){clearTimeout(r.tm);rooms.delete(r.pin);return}
  if(r.host===me.id)r.host=r.players.keys().next().value;
  bcast(r,{t:'bye',id:me.id});if(r.phase==='lobby')lobbyUpdate(r);
  checkQuota(r);if(r.phase==='score'&&r.q&&r.got.size>=r.players.size)closeSA(r)});
});

/* ---------- Relojes del servidor: snapshots a 15 Hz y regeneración de energía ---------- */
setInterval(()=>rooms.forEach(r=>{if(r.phase==='explore'||r.phase==='freeze')
 bcast(r,{t:'snap',p:[...r.players.values()].map(p=>[p.id,Math.round(p.x),Math.round(p.y),p.face,p.gl])})}),66);
/* Soft-Gating térmico (autoritativo): regeneración/drenaje por zona cada 250 ms. Una isla de calor recarga y descongela;
   sin energía → knockback a la zona verde contigua (nunca game over). */
const toSafe=p=>{const s=zoneOf(p).safe;if(!s)return false;p.x=s[0]*TILE;p.y=s[1]*TILE-29;p.t=Date.now();send(p.ws,{t:'fix',x:p.x,y:p.y});return true};
function addEn(r,p,d){
 if(!d)return;const old=p.en;p.en=Math.max(0,Math.min(100,p.en+d));
 if(p.en<=0){p.en=45;toSafe(p);send(p.ws,{t:'knock',en:45});return}
 if(p.en!==old)send(p.ws,{t:'en',e:p.en})}
setInterval(()=>rooms.forEach(r=>{if(r.phase!=='explore')return;r.players.forEach(p=>{
 const d=MM.DRAIN[zoneOf(p).color],warm=MM.heatAt(p.x+10,p.y+28);let e=0;
 if(warm&&d.heat){e=d.heat;p.frozen=0}                                        // isla de calor
 else{if(Date.now()>p.frozen)e+=d.regen||0;e-=d.passive||0;if(p.gl)e-=d.glide||0} // congelada tras fallar: sin regeneración
 addEn(r,p,e*.25)})}),250);
srv.listen(PORT,()=>console.log(`Math listo → http://localhost:${PORT}  (LAN: ${lan().join(', ')||'—'})`));
