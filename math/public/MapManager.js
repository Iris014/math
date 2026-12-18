/* MapManager.js — mapa concéntrico de Math. UMD: lo cargan el cliente (<script>) y server.js (require),
   así el mapa, las zonas y el drenaje tienen una sola fuente de verdad.
   Vista lateral: Bosque (oeste) · Costa (centro) · Acantilados (este, asciende) · Lago e Islas (sureste, agua)
   · Paso Nevado (norte: repisa nevada) · La Cumbre (centro/norte, sobre la Costa → descenso libre planeando).
   Tiles: 0 aire · 1 tierra/arena/nieve · 2 roca · 3 plataforma de paso · 4 compuerta · 5 agua (no sólida). */
(function(root){'use strict';
const T=32,W=340,H=76,GY=60,OX=90,QUOTA=8;
const COLORS={green:'#3fbf6f',yellow:'#e8b93a',red:'#e0483c',purple:'#8a55d6'};

/* Soft-Gating por zona (energía): regen/s · passive/s (drenaje pasivo) · jump (por salto) · glide/s · heat/s (isla de calor).
   Verde = seguro. Amarillo/Rojo/Morado exigen gestionar estamina; el servidor aplica estos valores. */
const DRAIN={green:{regen:5},yellow:{regen:1.5,jump:1.5,glide:3},red:{regen:0,passive:3,jump:2,glide:4,heat:8},purple:{regen:0,jump:2.5,glide:0,heat:8}};

/* Zonas en tiles [x0,x1,y0,y1]; gana la primera coincidencia. safe=[col,fila]: destino del knockback (zona verde contigua). */
const ZONES=[
 {id:'mirador',name:'Mirador',color:'green',label:'Verde',lv:'1',r:[291,316,22,30],safe:[297,24]},
 {id:'cumbre',name:'La Cumbre',color:'purple',label:'Morado',lv:'3',r:[184,210,0,16],safe:[297,24]},
 {id:'nevado',name:'Paso Nevado',color:'red',label:'Rojo',lv:'2',r:[209,316,12,22],safe:[297,24]},
 {id:'acantilados',name:'Acantilados',color:'yellow',label:'Amarillo',lv:'1-2',r:[240,300,22,55],safe:[232,54]},
 {id:'lago',name:'Lago e Islas',color:'green',label:'Verde',lv:'0-1',r:[240,339,56,75]},
 {id:'bosque',name:'Bosque Susurrante',color:'green',label:'Verde',lv:'1',r:[0,89,0,75]},
 {id:'costa',name:'Costa Inicial',color:'green',label:'Verde',lv:'0',r:[90,239,0,75]}];
const zoneAt=(tx,ty)=>ZONES.find(z=>tx>=z.r[0]&&tx<=z.r[1]&&ty>=z.r[2]&&ty<=z.r[3])||ZONES[6];

/* Islas de calor (fogatas / aguas termales): recargan energía y descongelan. [col, tipo, fila del suelo] radio 9 tiles. */
const HEAT=[[296,'fire',18],[283,'spring',18],[265,'fire',18],[243,'spring',18],[224,'fire',18],[213,'fire',18],[194,'fire',8]]
 .map(h=>({x:h[0]*T+16,y:h[2]*T,r:9*T,kind:h[1]}));
const heatAt=(px,py)=>HEAT.find(h=>Math.hypot(px-h.x,py-h.y)<h.r);        // px,py = pies del jugador
/* Corrientes ascendentes (tiles): planear dentro de ellas eleva al jugador */
const UPD=[{x0:201,x1:206,y0:3,y1:17},{x0:186,x1:199,y0:0,y1:7}];
const updraft=(tx,ty)=>UPD.some(u=>tx>=u.x0&&tx<=u.x1&&ty>=u.y0&&ty<=u.y1);

const PAL={ // s: tierra · a: borde superior · k: matas · r: roca · p: plataforma
 costa:{s:'#e8d296',a:'#f6e7b4',k:'#5fb36b',r:'#78858b',p:'#8a5a34'},bosque:{s:'#6b4a2f',a:'#5fb36b',k:'#3f8f4f',r:'#5a4a3a',p:'#7a4a24'},
 acantilados:{s:'#d9884a',a:'#f0b070',k:'#c9a043',r:'#b0643a',p:'#9a6a3a'},lago:{s:'#e8d296',a:'#f6e7b4',k:'#5fb36b',r:'#78858b',p:'#8a5a34'},
 nevado:{s:'#dbe9f4',a:'#ffffff',k:'#bcd7ea',r:'#8fa6b8',p:'#bfe3f5'},cumbre:{s:'#8a62c4',a:'#b48ae8',k:'#d0b0ff',r:'#6a4a9a',p:'#c8a8f0'},
 mirador:{s:'#6b8f3a',a:'#8fcf5a',k:'#5fb36b',r:'#78858b',p:'#8a5a34'}};

/* Entidad base de NPC interactivo: micro-narrativa por líneas; la herramienta opcional llega al terminar de hablar. */
class NPC{
 constructor(d){Object.assign(this,d);this.i=0}                            // d: {id,name,role,c,row,look,lines,gives}
 get px(){return this.c*T+16}
 near(x,y){return Math.abs(x-this.px)<2.2*T&&Math.abs(y-(this.row*T-14))<2.5*T}
 talk(inv){const line=this.lines[this.i++%this.lines.length];
  return{line,gift:this.gives&&!inv.has(this.gives)&&this.i>=this.lines.length?this.gives:null}}}

function build(){
 const map=Array.from({length:H},()=>new Uint8Array(W));
 const fill=(x0,x1,y0,y1,v)=>{for(let y=Math.max(0,y0);y<=Math.min(H-1,y1);y++)for(let x=Math.max(0,x0);x<=Math.min(W-1,x1);x++)map[y][x]=v};
 const c=x=>x+OX,gates=[];                                                  // la Costa conserva su diseño, desplazada al centro
 const gate=(col,y0,y1,level,spc,spr)=>gates.push({c:col,y0,y1,level,open:false,sp:{x:spc*T,y:spr*T-29}});

 fill(0,239,GY,H-1,1);                                                      // suelo base: Bosque + Costa
 /* Bosque Susurrante (oeste, verde): arroyos con troncos puente, árbol gigante con ramas, lomas */
 fill(20,27,GY,GY+3,5);fill(20,27,GY,GY,3);
 fill(54,61,GY,GY+3,5);fill(54,55,GY-1,GY-1,3);fill(58,59,GY-1,GY-1,3);
 fill(40,42,GY-4,GY-4,3);fill(47,49,GY-7,GY-7,3);fill(41,43,GY-10,GY-10,3);
 fill(36,38,GY-2,GY-1,1);fill(66,69,GY-2,GY-1,1);
 /* Costa Inicial (centro, verde): diseño de la fase 1 */
 fill(c(44),c(46),GY,H-1,0);fill(c(52),c(55),GY-2,GY-1,2);fill(c(64),c(70),GY,H-1,0);
 fill(c(90),c(93),GY-3,GY-3,3);fill(c(96),c(99),GY-6,GY-6,3);
 fill(c(104),239,GY-6,GY-1,2);fill(c(104),239,GY-6,GY-6,1);
 /* Lago e Islas (sureste, verde): agua nadable, islas lejanas que piden planeo largo, muelle para volver */
 fill(240,W-2,GY,69,5);fill(240,W-2,70,H-1,1);
 [[250,256,59],[266,272,58],[282,290,58],[300,306,59],[318,326,58],[330,338,58]].forEach(a=>fill(a[0],a[1],a[2],69,1));
 fill(240,242,GY-2,GY-2,3);fill(240,242,GY-5,GY-5,3);
 /* Acantilados (este, amarillo): columnas escalonadas, +4/+5 filas entre ellas → salto encadenado y planeo corto */
 [50,46,41,37,32,28].forEach((r,i)=>{const x0=243+8*i;fill(x0,x0+4,r,r+5,2);fill(x0,x0+4,r,r,1)});
 fill(291,312,24,27,2);fill(291,312,24,24,1);                               // Mirador: claro verde y zona segura
 /* Paso Nevado (norte, rojo): repisa larga con drenaje pasivo; escalón de acceso desde el Mirador */
 fill(209,312,18,20,2);fill(209,312,18,18,1);fill(314,317,21,21,3);
 fill(250,254,17,17,1);fill(272,276,16,17,1);
 /* La Cumbre (centro/norte, morado): pad, peldaños y pozo de corriente ascendente */
 fill(186,199,8,10,2);fill(186,199,8,8,1);fill(200,203,11,11,3);fill(204,207,14,14,3);
 /* Compuertas = ejercicios físicos (máx. 30 por sesión). Orden = índice en el servidor. */
 gate(c(82),GY-9,GY-1,0,c(78),GY);gate(c(122),GY-15,GY-7,1,c(118),GY-6);   // Costa
 gate(72,GY-9,GY-1,1,76,GY);gate(34,GY-9,GY-1,1,39,GY);                    // Bosque
 gate(262,29,40,1,259,41);gate(278,20,31,2,275,32);                         // Acantilados
 gate(286,46,57,1,283,58);                                                  // Lago (isla)
 gate(285,6,17,2,289,18);gate(245,6,17,2,249,18);                           // Paso Nevado (junto a fuentes de calor)
 gate(192,0,7,3,195,8);                                                     // Cumbre
 gates.forEach(g=>fill(g.c,g.c,g.y0,g.y1,4));
 fill(0,0,0,H-1,2);fill(W-1,W-1,0,H-1,2);                                  // muros del mundo

 const L=(id,name,role,col,row,ci,ai,lines,gives)=>new NPC({id,name,role,c:col,row,look:{c:ci,a:ai},lines,gives});
 const npcs=[ // 11 NPCs con micro-narrativa; Pala, Cubo y Mapa son opcionales
  L('pintora','Pintora','pintora',105,GY,5,1,['Pinto la cima desde aquí: se ve morada.','Verde, amarillo, rojo, morado: así sube la dificultad.']),
  L('corredor','Corredor','corredor',124,GY,0,3,['Entreno planeando: suelta el salto y mantenlo en el aire.','Toma esta pala; yo ya no la uso.'],'Pala'),
  L('guarda','Guardabosques','guardabosques',8,GY,3,1,['El bosque susurra ecuaciones entre los troncos.','Cruza los arroyos por los troncos y no te apures.','Lleva este cubo de agua; algún día apagará un fuego.'],'Cubo'),
  L('anciano','Anciano','anciano de los troncos',48,GY,2,0,['Ese árbol gigante tiene mil años.','Sus ramas son escalones, si sabes encadenar saltos.']),
  L('nina','Niña','buscadora de cofres',64,GY,4,2,['Perdí mi cofre entre los helechos.','Dicen que los cofres aman a quien resuelve sin prisa.']),
  L('escaladora','Escaladora','escaladora',255,46,1,1,['Los acantilados piden salto doble y planeo corto.','Toma mi mapa del tesoro: marca las islas del lago.'],'Mapa'),
  L('geologo','Geólogo','geólogo',298,24,2,3,['El amarillo cansa: saltar y planear gasta energía.','Si te quedas sin ella, vuelves aquí, sin castigo.']),
  L('pescadora','Pescadora','pescadora',303,59,1,2,['En el agua el salto te empuja hacia arriba: nada.','Las islas lejanas piden planeo largo.']),
  L('barquero','Barquero','barquero',334,58,0,1,['Desde la cumbre se baja planeando hasta este muelle.','Aquí el viento nunca falta.']),
  L('montanista','Montañista','montañista',262,18,5,2,['El frío drena tu energía: quédate cerca de las fogatas.','Las aguas termales también te descongelan.']),
  L('monje','Monje','monje del viento',195,8,4,0,['Desde aquí cualquier bioma queda a un planeo de distancia.','La corriente ascendente te sostiene: salta y no sueltes.'])];

 const landmarks=[{k:'tree',c:45,row:GY},{k:'arch',c:253,row:46},{k:'pier',c:322,row:58},{k:'spire',c:256,row:18},{k:'beacon',c:188,row:8}];
 const PIC=[{c:c(27),y:GY-3,s:'→'},{c:c(42),y:GY-3,s:'↑'},{c:c(50),y:GY-3,s:'↑'},{c:c(67),y:GY-6,s:'↑↑ ⌒'},{c:241,y:GY-9,s:'↑↑'},{c:300,y:15,s:'♨'}];
 const crabs=[10,48,102,120,166,176].map((x,i)=>({x:x*T,r:3*T,i}));
 const tile=(px,py)=>{const x=Math.floor(px/T),y=Math.floor(py/T);return x<0||y<0||x>=W||y>=H?0:map[y][x]};
 return{map,fill,gates,npcs,landmarks,PIC,crabs,tile,
  chest:{x:c(140)*T,y:(GY-6)*T-26,w:30,h:26,open:false},spawn:{x:c(22)*T,y:GY*T-29}}}

const API={T,W,H,GY,QUOTA,COLORS,DRAIN,ZONES,HEAT,UPD,PAL,zoneAt,heatAt,updraft,NPC,build};
if(typeof module!=='undefined'&&module.exports)module.exports=API;else root.MapManager=API;
})(typeof window!=='undefined'?window:globalThis);
