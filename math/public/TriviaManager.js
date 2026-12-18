/* TriviaManager (cliente) — muestra el ejercicio que dicta el servidor, dibuja el cronómetro y envía la respuesta.
   Autoritativo: la respuesta correcta y el puntaje viven solo en server.js; aquí nunca se conocen antes de responder. */
class TriviaManager{
 constructor(root,send){
  this.root=root;this.send=send;this.q=null;this.pending=false;this.locked=true;this.ht=0;this.last=undefined;
  root.addEventListener('click',e=>{const b=e.target.closest('[data-i]');if(b)this.answer(+b.dataset.i);
   if(e.target.closest('[data-p]')&&this.q)this.play(this.q.media);
   if(e.target.closest('[data-t]')&&this.q){const a=this.root.querySelector('.alt');a.hidden=false;a.textContent=this.q.media.text||''}})}  // texto alternativo (accesibilidad)
 /** true desde que se pide el ejercicio hasta que se resuelve: la pausa diegética queda bloqueada */
 get active(){return this.pending||!!this.q}
 ask(ex){if(this.active)return;this.pending=true;this.send({t:'ask',ex});
  setTimeout(()=>{if(this.pending&&!this.q)this.pending=false},4000)}   // red de seguridad si el servidor no responde
 begin(q){
  clearTimeout(this.ht);this.q=q;this.pending=false;this.locked=false;this.last=undefined;
  const A=TriviaManager.AXES,e=TriviaManager.esc;this.root.hidden=false;
  this.root.innerHTML=`<div class="meta">${q.mode=='sa'?`Score Attack ${q.n}/${q.of} · `:''}${A[q.axis]} · ${q.kind=='applied'?'situación aplicada':'práctica'}</div>`
   +(q.media&&q.media.type=='audio'?`<div class="media"><button data-p>▶ Escuchar</button> <button class="g" data-t>Mostrar texto</button><div class="alt" hidden></div></div>`:'')   // multimedia sonora
   +(q.media&&q.media.type=='svg'?`<div class="media">${q.media.src}</div>`:'')   // multimedia visual (SVG enviado por el servidor)
   +`<div class="q">${e(q.prompt)}</div><div class="opts">${q.options.map((o,i)=>`<button data-i="${i}">${i+1} · ${e(o)}</button>`).join('')}</div><div class="tb"><i></i></div><div class="ex"></div>`;
  const bar=this.root.querySelector('.tb i');bar.style.transition='none';bar.style.width='100%';
  setTimeout(()=>{bar.style.transition=`width ${q.time}s linear`;bar.style.width='0'},30);
  if(q.media&&q.media.type=='audio')this.play(q.media)}
 /** audio: 'tts' = dictado matemático (voz del navegador) · 'tones' = pista sonora [[Hz,seg],…] (Hz 0 = silencio) */
 play(m){const v=this.vol==null?.6:this.vol;if(v<=0||!m)return;
  if(m.mode=='tts'&&window.speechSynthesis){speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(m.text);u.lang='es-ES';u.rate=.9;u.volume=v;speechSynthesis.speak(u)}
  else if(m.mode=='tones'){const A=TriviaManager.ac=TriviaManager.ac||new(window.AudioContext||window.webkitAudioContext)();let t=A.currentTime+.05;
   m.seq.forEach(s=>{const o=A.createOscillator(),g=A.createGain();o.frequency.value=s[0]||1;g.gain.value=s[0]?.2*v:0;o.connect(g);g.connect(A.destination);o.start(t);o.stop(t+s[1]*.92);t+=s[1]})}}
 answer(i){if(!this.q||this.locked)return;this.locked=true;this.mark(i,'sel');this.send({t:'ans',i})}
 key(n){if(this.q&&n<this.q.options.length)this.answer(n)}
 mark(i,c){const b=this.root.querySelector(`[data-i="${i}"]`);if(b)b.classList.add(c)}
 /** resultado del servidor para un ejercicio de exploración */
 res(m){
  if(m.deny){this.pending=false;return}
  if(m.mode=='sa'){this.last=m.ok;return}                 // en Score Attack se revela al cerrar la pregunta
  this.reveal(m.ok?null:m.right,m.explain,m.ok);this.q=null;
  this.ht=setTimeout(()=>this.hide(),m.ok?900:2400)}
 /** cierre de una pregunta de Score Attack */
 end(m){this.reveal(m.right,m.explain,this.last);this.q=null;this.ht=setTimeout(()=>this.hide(),2200)}
 reveal(right,txt,ok){
  const r=this.root,s=r.querySelector('.sel');if(right!=null)this.mark(right,'good');
  if(s){s.classList.remove('sel');s.classList.add(ok?'good':'bad')}
  r.querySelector('.ex').textContent=txt||'';r.querySelectorAll('button').forEach(b=>b.disabled=true)}
 hide(){clearTimeout(this.ht);this.q=null;this.root.hidden=true}
 static esc(s){return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}}
TriviaManager.AXES={num:'Números',alg:'Álgebra y Funciones',geo:'Geometría y Trigonometría',est:'Probabilidad y Estadística',cal:'Cálculo Infinitesimal'};
