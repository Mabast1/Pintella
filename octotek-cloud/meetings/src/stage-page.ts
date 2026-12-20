// The Stage: the page a colleague's bot shares as its screen in a call (1280x720, 15 fps after
// Recall). The content sits on a camera that glides in to what is being talked about; on top, the
// colleague's own pointer moves on soft curves, rings its clicks, and lights up or underlines what
// it means. Everything is drawn for a video encoder: calm motion, big type, nothing that flickers.

export type StageView = {
  name: string
  color: string
  productName: string
  /** The discreet product mark in the corner; workspaces can turn it off. */
  showMark: boolean
  avatarUrl: string | null
  /** null for a preview driven from the page itself. */
  liveUrl: string | null
  fontUrl: string
  monoUrl: string
  /** Scenes and state to start from (a preview, or a reload mid-demo). */
  initial?: unknown
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
}

/** Pintella™ pink: the pointer, highlights and marks on every Stage, whatever the colleague's color. */
const BRAND_PINK = '#f24e6e'

const STYLE = `
*{box-sizing:border-box;margin:0;padding:0}
html{width:100%;height:100%;overflow:hidden;background:#0e0e14}
body{transform-origin:0 0;position:relative}
body{width:1280px;height:720px;overflow:hidden;background:#0e0e14;color:#ecebf3;font-family:Outfit,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.bar{position:absolute;left:24px;right:24px;top:14px;height:40px;display:flex;align-items:center;gap:16px}
.who{display:flex;align-items:center;gap:10px;height:40px;padding:0 16px 0 5px;border-radius:999px;background:#1a1a23;border:1px solid rgba(255,255,255,.08);font-size:17px;font-weight:600;white-space:nowrap}
.who img,.who .mono{width:30px;height:30px;border-radius:50%;background:color-mix(in srgb,var(--c) 30%,#1a1a23);object-fit:contain}
.who .mono{display:grid;place-items:center;font-size:15px;font-weight:700;color:#fff;background:var(--c)}
.who .live{width:8px;height:8px;border-radius:50%;background:var(--c);box-shadow:0 0 0 4px color-mix(in srgb,var(--c) 25%,transparent)}
.chapters{flex:1;display:flex;justify-content:center;gap:6px;min-width:0}
.chapters span{max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:8px 14px;border-radius:999px;font-size:15px;font-weight:500;color:#8f8ca3;transition:color .4s,background .4s}
.chapters span.on{color:#fff;background:color-mix(in srgb,var(--c) 22%,#1a1a23)}
.mark{font-size:15px;font-weight:600;color:#77748a;letter-spacing:.01em;white-space:nowrap}
.card{position:absolute;left:24px;top:66px;width:1232px;height:630px;border-radius:22px;background:#15151d;overflow:hidden;box-shadow:0 0 0 1px rgba(255,255,255,.07),0 30px 80px rgba(0,0,0,.35)}
.bar{transition:opacity .35s ease}
.card{transition:left .45s cubic-bezier(.2,.8,.2,1),top .45s cubic-bezier(.2,.8,.2,1),width .45s cubic-bezier(.2,.8,.2,1),height .45s cubic-bezier(.2,.8,.2,1),border-radius .45s ease}
body.full .bar{opacity:0;pointer-events:none}
body.full .card{left:0;top:0;width:1280px;height:720px;border-radius:0;box-shadow:none}
body.full .paused{inset:0;border-radius:0}
.camera{position:absolute;inset:0;transform-origin:0 0}
.scene{position:absolute;inset:0;padding:44px 56px;overflow:hidden;opacity:0;transform:scale(.985);transition:opacity .38s ease,transform .5s cubic-bezier(.2,.8,.2,1)}
.scene.in{opacity:1;transform:none}
.scene header{display:flex;align-items:baseline;gap:18px;margin-bottom:24px}
.scene header h1{font-size:34px;font-weight:700;letter-spacing:-.015em}
.scene header .path{font:500 17px Mono,monospace;color:#8f8ca3}
.title{display:flex;flex-direction:column;justify-content:center;padding:0 96px}
.title h1{font-size:68px;line-height:1.05;font-weight:700;letter-spacing:-.025em;max-width:960px}
.title p{margin-top:22px;font-size:28px;color:#a9a6bb;max-width:880px;line-height:1.35}
.title:before{content:"";width:64px;height:6px;border-radius:3px;background:var(--c);margin-bottom:30px}
.doc article{font-size:25px;line-height:1.5;color:#dcdae6;max-width:1040px}
.doc article>*+*{margin-top:16px}
.doc h1{font-size:40px;line-height:1.15;color:#fff;font-weight:700;letter-spacing:-.015em}
.doc h2{font-size:32px;color:#fff;font-weight:700;margin-top:28px}
.doc h3{font-size:27px;color:#fff;font-weight:600}
.doc ul,.doc ol{padding-left:34px}.doc li{padding-left:6px}.doc li+li{margin-top:8px}
.doc li::marker{color:var(--c)}
.doc blockquote{border-left:5px solid var(--c);padding:6px 0 6px 22px;color:#c4c1d3}
.doc code{font:500 .88em Mono,monospace;background:#22222d;border-radius:7px;padding:2px 8px}
.doc pre{font-variant-ligatures:none;background:#101017;border-radius:16px;padding:18px 22px;font:500 20px/1.5 Mono,monospace;overflow:hidden}
.doc pre code{background:none;padding:0}
.doc hr{border:0;height:1px;background:rgba(255,255,255,.1)}
.doc u{text-decoration-color:var(--c);text-underline-offset:4px}
.code{padding:36px 0 36px}.code header{padding:0 48px}
.lines{font:500 21px/1.62 Mono,monospace;color:#d8d6e4;font-variant-ligatures:none}
.ln{display:flex;padding:0 48px 0 0;white-space:pre}
.ln s{text-decoration:none;white-space:pre}
.ln i{flex:0 0 84px;text-align:right;padding-right:28px;font-style:normal;color:#5d5a70}
.diff .ln{padding-left:48px}
.diff .add{background:rgba(91,228,155,.1);color:#a9f1c8}.diff .del{background:rgba(255,92,120,.1);color:#ffb3c1}
.diff .hunk{color:#7aa7ff}.diff .meta{color:#8f8ca3}
.tk{color:#ff7ab6}.ts{color:#a6e3a1}.tn{color:#fab387}.tc{color:#6c6a80;font-style:italic}.tf{color:#89b4fa}.tt{color:#f9e2af}
.image figure{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px}
.image img{max-width:100%;max-height:470px;border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.4)}
.image figcaption{font-size:21px;color:#a9a6bb}
.chart svg{display:block;margin:6px auto 0}
.chart .grid{stroke:rgba(255,255,255,.07);stroke-width:1.5}
.chart .ax{fill:#8f8ca3;font:500 17px Outfit,system-ui}
.legend{display:flex;gap:22px;justify-content:center;font-size:18px;color:#c4c1d3}
.legend i{display:inline-block;width:14px;height:14px;border-radius:4px;margin-right:8px;vertical-align:-1px}
.browser{padding:0}
.browser .frame{position:absolute;inset:0;background:#0e0e14}
.browser .shot{position:absolute;inset:0;width:100%;height:100%;display:block;opacity:0;transition:opacity .35s ease}
.browser.live .shot{opacity:1}
.browser .els{position:absolute;inset:0;pointer-events:none}
.browser .els div{position:absolute}
.browser .waiting{position:absolute;inset:0;display:flex;gap:14px;align-items:center;justify-content:center;font-size:22px;color:#a9a6bb;background:#15151d;transition:opacity .35s ease}
.browser .waiting .dot{width:10px;height:10px;border-radius:50%;background:var(--c);animation:pulse 1.4s ease-in-out infinite}
@keyframes pulse{0%,100%{opacity:.35;transform:scale(.8)}50%{opacity:1;transform:scale(1.15)}}
.browser.live .waiting{opacity:0;pointer-events:none}
#spot{position:absolute;border-radius:16px;pointer-events:none;opacity:0;box-shadow:0 0 0 2400px rgba(7,7,11,.3),0 0 0 3px var(--c),0 0 36px 6px color-mix(in srgb,var(--c) 55%,transparent)}
#spot.on{animation:flash 1.6s cubic-bezier(.3,0,.2,1) forwards}
@keyframes flash{0%{opacity:0;transform:scale(1.04)}14%{opacity:1;transform:scale(1)}60%{opacity:1}100%{opacity:0}}
#ink{position:absolute;inset:0;pointer-events:none;overflow:visible}
#ink path{fill:none;stroke:var(--c);stroke-width:6;stroke-linecap:round;filter:drop-shadow(0 0 6px color-mix(in srgb,var(--c) 60%,transparent))}
.ring{position:absolute;width:20px;height:20px;margin:-10px 0 0 -10px;border-radius:50%;border:3px solid var(--c);pointer-events:none;animation:ring .62s cubic-bezier(.2,.7,.3,1) forwards}
@keyframes ring{from{transform:scale(.4);opacity:1}to{transform:scale(3.4);opacity:0}}
.ptr{position:absolute;left:0;top:0;pointer-events:none;will-change:transform;opacity:0;transition:opacity .45s ease}
.ptr.show{opacity:1}
.ptr.ghost{transition:none}
.ptr svg{display:block;filter:drop-shadow(0 6px 10px rgba(0,0,0,.45))}
.ptr .tag{position:absolute;left:30px;top:16px;padding:5px 12px 6px;border-radius:999px;transition:left .25s ease,right .25s ease,opacity .35s ease;background:var(--c);color:#fff;font-size:15px;font-weight:600;white-space:nowrap;box-shadow:0 6px 16px rgba(0,0,0,.35)}
.ptr .halo{position:absolute;left:-14px;top:-14px;width:28px;height:28px;border-radius:50%;opacity:0}
.ptr.thinking .halo{opacity:1;background:conic-gradient(from 0deg,transparent,color-mix(in srgb,var(--c) 85%,#fff),transparent 60%);-webkit-mask:radial-gradient(circle,transparent 9px,#000 10px);animation:spin 1.1s linear infinite}
.ptr svg{transform-origin:3px 3px;transition:transform .25s ease}
.ptr.press svg{transform:scale(.86);transition:transform .08s ease}
.ptr.flip svg{transform:scaleX(-1)}
.ptr.rest .tag{opacity:0}
.caption.top{bottom:auto;top:22px}
.ptr.flip.press svg{transform:scaleX(-1) scale(.86)}
.ptr.flip .tag{left:auto;right:56px}
@keyframes spin{to{transform:rotate(360deg)}}
.caption{position:absolute;left:50%;bottom:22px;transform:translate(-50%,12px);max-width:860px;padding:10px 22px 11px;border-radius:14px;background:rgba(18,18,26,.92);border:1px solid rgba(255,255,255,.1);font-size:21px;line-height:1.35;font-weight:500;text-align:center;opacity:0;transition:opacity .3s ease,transform .3s ease;backdrop-filter:blur(8px)}
.caption.on{opacity:1;transform:translate(-50%,0)}
.paused{position:absolute;inset:66px 24px 24px;border-radius:22px;display:grid;place-items:center;background:rgba(14,14,20,.55);backdrop-filter:blur(14px);font-size:30px;font-weight:600;opacity:0;transition:opacity .4s ease}
body.paused .paused{opacity:1}
`

// Plain ES5-style script: it runs in the bot's browser with nothing loaded around it.
const SCRIPT = `
var card=document.querySelector('.card'),camera=document.querySelector('.camera'),chapters=document.querySelector('.chapters');
var spot=document.getElementById('spot'),ink=document.getElementById('ink'),captionEl=document.querySelector('.caption');
var ptr=document.getElementById('ptr'),ghosts=[document.getElementById('g1'),document.getElementById('g2')];
// The card's box on the Stage. A shared browser fills the whole screen, edge to edge, so the
// page is shown at full size; other scenes sit in the card under the bar.
var FRAMED={x:24,y:66,w:1232,h:630},FULL={x:0,y:0,w:1280,h:720},CARD=FRAMED;
function fit(full){CARD=full?FULL:FRAMED;document.body.classList.toggle('full',full)}
var state={scenes:[],index:0},sceneEl=null,clock=0,timers=[];
// Pointer: where it is, where it is going, and the curve between.
var restAt=0,pos={x:1040,y:560},move=null,anchor=null,anchorOnIt=false,trail=[],shown=false,lastActive=0;
// Camera: scale and offset, eased toward a goal.
var cam={s:1,x:0,y:0},camFrom=null,camGoal={s:1,x:0,y:0},camAt=0,CAM_MS=820;
var focus=null,inkPath=null;
function now(){return Date.now()+clock}
function ease(t){return t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2}
function easeOut(t){return 1-Math.pow(1-t,3)}
function render(){
 chapters.innerHTML='';
 state.scenes.forEach(function(scene,i){var s=document.createElement('span');s.textContent=scene.label||('Part '+(i+1));if(i===state.index)s.className='on';chapters.appendChild(s)});
}
function showScene(index,instant){
 if(!state.scenes.length)return;
 index=Math.max(0,Math.min(state.scenes.length-1,index));
 var changed=index!==state.index||!sceneEl;state.index=index;render();
 if(!changed)return;
 clearMarks();zoomTo(null,true);
 var old=sceneEl,holder=document.createElement('div');holder.innerHTML=state.scenes[index].html;
 sceneEl=holder.firstChild;fit(sceneEl.classList.contains('browser'));camera.appendChild(sceneEl);sceneEl.getBoundingClientRect();
 if(instant)sceneEl.style.transition='none';
 requestAnimationFrame(function(){sceneEl.classList.add('in')});
 if(old){old.classList.remove('in');setTimeout(function(){if(old.parentNode)old.parentNode.removeChild(old)},520)}
 if(browserEl())drawBrowser();
}
// What a target names on screen: one part, a range of parts, or a spot.
function parts(target){
 if(!sceneEl||!target)return [];
 if(target.el===undefined)return [];
 var all=[].slice.call(sceneEl.querySelectorAll('[data-el]')),from=-1,to=-1;
 for(var i=0;i<all.length;i++){var id=all[i].getAttribute('data-el');if(id===target.el)from=i;if(target.to&&id===target.to)to=i}
 if(from<0)return [];if(!target.to)return [all[from]];if(to<0)to=from;if(to<from){var t=from;from=to;to=t}
 var picked=[],first=all[from];for(var j=from;j<=to;j++){if(all[j].parentNode===first.parentNode)picked.push(all[j])}return picked;
}
// A part's own box: the words of a line of text or code, not the empty width of its row.
var TEXT=/^(P|LI|H1|H2|H3|BLOCKQUOTE|FIGCAPTION)$/;
function rectOf(el){
 if(el.classList.contains('ln'))return unview(el.lastElementChild.getBoundingClientRect());
 if(TEXT.test(el.tagName)){var r=document.createRange();r.selectNodeContents(el);var q=r.getBoundingClientRect();if(q.width)return unview(q)}
 return unview(el.getBoundingClientRect());
}
// The Stage is 1280x720. In the call it is exactly that; opened in a window of another size (a
// preview), it is scaled to fit whole, and boxes read on screen are taken back to Stage pixels.
var view={s:1,x:0,y:0};
function fitView(){var s=Math.min(innerWidth/1280,innerHeight/720)||1;
 view={s:s,x:(innerWidth-1280*s)/2,y:(innerHeight-720*s)/2};
 document.body.style.transform=Math.abs(s-1)<.002?'':'translate('+view.x+'px,'+view.y+'px) scale('+s+')'}
function unview(r){if(view.s===1&&!view.x&&!view.y)return r;
 var l=(r.left-view.x)/view.s,t=(r.top-view.y)/view.s;
 return{left:l,top:t,right:l+r.width/view.s,bottom:t+r.height/view.s,width:r.width/view.s,height:r.height/view.s}}
fitView();addEventListener('resize',fitView);
// Box of a target in Stage pixels, as it looks now through the camera.
function box(target){
 if(target&&target.x!==undefined){return{x:CARD.x+target.x*CARD.w,y:CARD.y+target.y*CARD.h,w:0,h:0}}
 var els=parts(target);if(!els.length)return null;
 var l=1e9,t=1e9,r=-1e9,b=-1e9;els.forEach(function(el){var q=rectOf(el);l=Math.min(l,q.left);t=Math.min(t,q.top);r=Math.max(r,q.right);b=Math.max(b,q.bottom)});
 l=Math.max(l,CARD.x+6);r=Math.min(r,CARD.x+CARD.w-6);t=Math.max(t,CARD.y+4);b=Math.min(b,CARD.y+CARD.h-4);
 return{x:l,y:t,w:Math.max(0,r-l),h:Math.max(0,b-t)};
}
// Box in the scene's own pixels (no camera), to plan the camera and scrolling.
function sceneBox(target){
 var b=box(target);if(!b)return null;
 return{x:(b.x-CARD.x-cam.x)/cam.s,y:(b.y-CARD.y-cam.y)/cam.s,w:b.w/cam.s,h:b.h/cam.s};
}
// Long code and docs scroll so the part is in view first.
function reveal(target,done){
 var b=sceneBox(target);if(!b||!sceneEl){done();return}
 var top=sceneEl.scrollTop,view=CARD.h,margin=90,goal=top;
 if(sceneEl.scrollHeight<=view+2){done();return}
 if(b.y<40)goal=top+b.y-margin;else if(b.y+b.h>view-60)goal=top+Math.min(b.y-margin,b.y+b.h-view+margin+60);
 goal=Math.max(0,Math.min(sceneEl.scrollHeight-view,goal));
 if(Math.abs(goal-top)<4){done();return}
 var start=performance.now(),from=top,ms=Math.min(900,380+Math.abs(goal-top)*.6),el=sceneEl;
 (function step(){var t=Math.min(1,(performance.now()-start)/ms);el.scrollTop=from+(goal-from)*ease(t);if(t<1)requestAnimationFrame(step);else done()})();
}
// A zoom is a short look, never a place to stay: it eases back out on its own (sooner on a live
// browser tab, whose page can change under it), and any step in the tab ends it at once.
var zoomTimer=null,ZOOM_HOLD=6500,ZOOM_HOLD_BROWSER=4000;
function zoomTo(target,instant){
 clearTimeout(zoomTimer);zoomTimer=null;
 if(target)zoomTimer=setTimeout(function(){zoomTo(null)},browserEl()?ZOOM_HOLD_BROWSER:ZOOM_HOLD);
 var goal={s:1,x:0,y:0};
 if(target){var b=sceneBox(target);if(b){
  var s=Math.max(1.25,Math.min(2,Math.min(CARD.w*.72/Math.max(b.w,40),CARD.h*.62/Math.max(b.h,24))));
  var cx=b.x+b.w/2,cy=b.y+b.h/2;goal={s:s,x:Math.min(0,Math.max(CARD.w-CARD.w*s,CARD.w/2-cx*s)),y:Math.min(0,Math.max(CARD.h-CARD.h*s,CARD.h/2-cy*s))}}}
 camFrom={s:cam.s,x:cam.x,y:cam.y};camGoal=goal;camAt=performance.now();
 if(instant){cam=goal;camFrom=null}
}
// Words: lines of code and text, as opposed to buttons, bars and pictures.
function textual(target){return parts(target).some(function(el){return el.classList.contains('ln')||TEXT.test(el.tagName)})}
// Where the tip rests. Words are pointed at from just after their end, the arrow angled back at
// them, so nothing it points at is covered; with no room on the right it points from the left,
// mirrored. Anything else (and anything clicked) gets the tip on it.
function aimAt(target,onIt){var b=box(target);if(!b)return null;
 if(browserEl())return aimTab(b,onIt);
 if(onIt||!(b.w>260||textual(target)))return{x:b.x+b.w/2,y:b.y+b.h/2,flip:false};
 var y=b.y+Math.min(b.h/2,22)-2;
 if(b.x+b.w+150<CARD.x+CARD.w)return{x:b.x+b.w+20,y:y,flip:false};
 return{x:Math.max(CARD.x+40,b.x-20),y:y,flip:true};
}
// On a browser tab the tip touches what it means, so nobody mistakes it for its neighbor: a
// button, link or label is touched at its right end, the arrow angled back over empty space; a
// wide field or row at the end of its first words; a big area (a picture, a video) in its middle.
function aimTab(b,onIt){
 if(onIt||b.w>520||b.h>140)return{x:b.x+b.w/2,y:b.y+b.h/2,flip:false};
 var y=b.y+b.h/2;
 // A long line of words: touched at its start from the left, the arrow over the margin, so it
 // never hides the words being read.
 if(b.w>240){if(b.x>70)return{x:b.x-3,y:b.y+Math.min(b.h*.62,22),flip:true};return{x:b.x+Math.min(150,b.w*.4),y:y,flip:false}}
 // A checkbox, dot or icon usually has its label or count on its right: touch it from the left,
 // so the arrow never sits on the words beside it.
 if(b.w<=36&&b.h<=36&&b.x>70)return{x:b.x-2,y:b.y+b.h*.6,flip:true};
 // Just past its last letter, low on the line: touching it without hiding a word of it.
 y=b.y+b.h*.62;
 if(b.x+b.w+60<CARD.x+CARD.w)return{x:b.x+b.w+3,y:y,flip:false};
 return{x:b.x-3,y:y,flip:true};
}
function setFlip(on){ptr.classList.toggle('flip',!!on);ghosts.forEach(function(g){g.classList.toggle('flip',!!on)})}
function moveTo(target,then,onIt){
 var aim=aimAt(target,onIt);if(!aim){if(then)then();return}
 setFlip(aim.flip);
 showPointer();
 var dx=aim.x-pos.x,dy=aim.y-pos.y,dist=Math.sqrt(dx*dx+dy*dy);
 if(dist<3){anchor=target;anchorOnIt=!!onIt;if(then)then();return}
 // A soft arc, bending a little to one side; longer moves take a little longer, never long.
 var bend=Math.min(90,dist*.16)*(dx>=0?-1:1);
 move={from:{x:pos.x,y:pos.y},target:target,onIt:!!onIt,c:{x:pos.x+dx*.5-dy/dist*bend,y:pos.y+dy*.5+dx/dist*bend},start:performance.now(),ms:Math.max(420,Math.min(1050,300+dist*.55)),then:then||null};
 anchor=null;
}
function showPointer(){lastActive=Date.now();if(!shown){shown=true;ptr.classList.add('show')}}
function ring(){var r=document.createElement('div');r.className='ring';r.style.left=pos.x+'px';r.style.top=pos.y+'px';document.body.appendChild(r);setTimeout(function(){r.remove()},700);ptr.classList.add('press');setTimeout(function(){ptr.classList.remove('press')},140)}
function clearMarks(){focus=null;spot.classList.remove('on');ink.innerHTML='';inkPath=null}
// A brief flash that says where; the screen is back to normal a moment later.
function highlight(target){focus={kind:'spot',target:target};spot.classList.remove('on');void spot.offsetWidth;spot.classList.add('on');ink.innerHTML='';inkPath=null}
function underline(target){
 spot.classList.remove('on');focus={kind:'ink',target:target};
 ink.innerHTML='<path/>';inkPath=ink.firstChild;var b=box(target);if(!b)return;
 drawInk(b);var len=inkPath.getTotalLength();inkPath.style.strokeDasharray=len;inkPath.style.strokeDashoffset=len;
 inkPath.getBoundingClientRect();inkPath.style.transition='stroke-dashoffset .6s cubic-bezier(.3,.7,.3,1)';inkPath.style.strokeDashoffset='0';
}
function drawInk(b){if(!inkPath)return;var y=b.y+b.h+6,x1=b.x-4,x2=b.x+Math.min(b.w,900)+4,m=(x1+x2)/2;
 inkPath.setAttribute('d','M'+x1+' '+(y+2)+' Q'+m+' '+(y+9)+' '+x2+' '+(y-1))}
function act(cue){
 switch(cue.action){
  case 'point':reveal(cue.target,function(){moveTo(cue.target)});break;
  case 'click':if(browserEl())zoomTo(null);reveal(cue.target,function(){moveTo(cue.target,function(){ring();
   // After the press the tip steps off to the right of what it pressed, so the result shows.
   if(browserEl())setTimeout(function(){if(anchor===cue.target&&!move)moveTo(cue.target)},650)},!!browserEl())});break;
  case 'highlight':reveal(cue.target,function(){moveTo(cue.target);highlight(cue.target)});break;
  case 'underline':reveal(cue.target,function(){moveTo(cue.target);setTimeout(function(){underline(cue.target)},250)});break;
  case 'scroll':if(browserEl())zoomTo(null);reveal(cue.target,function(){});break;
  case 'zoom':reveal(cue.target,function(){zoomTo(cue.target);moveTo(cue.target)});break;
  case 'zoom-out':zoomTo(null);break;
  case 'clear':clearMarks();zoomTo(null);break;
  case 'next':showScene(state.index+1);break;
  case 'back':showScene(state.index-1);break;
  case 'scene':showScene(cue.index);break;
 }
}
function at(when,fn){var wait=when?when-now():0;if(wait<=8){fn();return}timers.push(setTimeout(fn,wait))}
var captionTimer=null;
function caption(text,ms){clearTimeout(captionTimer);captionEl.textContent=text;captionEl.classList.add('on');captionTimer=setTimeout(function(){captionEl.classList.remove('on')},ms+700)}
function frame(){
 var t=performance.now();
 if(camFrom){var k=Math.min(1,(t-camAt)/CAM_MS),e=ease(k);cam={s:camFrom.s+(camGoal.s-camFrom.s)*e,x:camFrom.x+(camGoal.x-camFrom.x)*e,y:camFrom.y+(camGoal.y-camFrom.y)*e};if(k>=1)camFrom=null}
 camera.style.transform='translate('+cam.x.toFixed(2)+'px,'+cam.y.toFixed(2)+'px) scale('+cam.s.toFixed(4)+')';
 if(move){var k2=Math.min(1,(t-move.start)/move.ms),e2=ease(k2),aim=aimAt(move.target,move.onIt)||move.from,u=1-e2;
  pos={x:u*u*move.from.x+2*u*e2*move.c.x+e2*e2*aim.x,y:u*u*move.from.y+2*u*e2*move.c.y+e2*e2*aim.y};
  if(k2>=1){anchor=move.target;anchorOnIt=move.onIt;restAt=t;var then=move.then;move=null;if(then)then()}}
 else if(anchor){var a=aimAt(anchor,anchorOnIt);if(a){pos.x+=(a.x-pos.x)*.25;pos.y+=(a.y-pos.y)*.25}}
 trail.push({t:t,x:pos.x,y:pos.y});while(trail.length&&trail[0].t<t-140)trail.shift();
 ptr.style.transform='translate('+pos.x.toFixed(1)+'px,'+pos.y.toFixed(1)+'px)';
 // On a web page the name tag fades once the pointer rests, so it never sits over the words being
 // read; the caption moves to the top while the pointer works in the lower part of the page.
 var tab=!!browserEl();ptr.classList.toggle('rest',tab&&!move&&t-restAt>900);
 // The side is picked while no caption shows, so it stays put through a run of lines.
 // Only a clear move to the other half switches it, so it doesn't dodge back and forth.
 if(!captionEl.classList.contains('on')){if(!tab||!shown||pos.y<300)captionEl.classList.remove('top');else if(pos.y>470)captionEl.classList.add('top')}
 // Two faint copies trail a fast move, so it reads as one smooth sweep at 15 frames a second.
 [50,100].forEach(function(lag,i){var g=ghosts[i],p=null;for(var j=trail.length-1;j>=0;j--){if(trail[j].t<=t-lag){p=trail[j];break}}
  var d=p?Math.abs(p.x-pos.x)+Math.abs(p.y-pos.y):0;g.style.opacity=shown&&d>14?(i?.12:.24):0;if(p)g.style.transform='translate('+p.x.toFixed(1)+'px,'+p.y.toFixed(1)+'px)'});
 if(focus){var b=box(focus.target);if(b){if(focus.kind==='spot'){var pad=10;spot.style.left=(b.x-pad)+'px';spot.style.top=(b.y-pad)+'px';spot.style.width=(b.w+pad*2)+'px';spot.style.height=(b.h+pad*2)+'px'}else drawInk(b)}}
 if(shown&&!move&&!focus&&Date.now()-lastActive>7000){shown=false;ptr.classList.remove('show')}
 requestAnimationFrame(frame);
}
function apply(e){
 if(e.type==='clock'){clock=e.now-Date.now()}
 else if(e.type==='stage'){var keep=state.index;state={scenes:e.scenes||[],index:e.index||0};sceneEl&&sceneEl.remove();sceneEl=null;showScene(state.index,true);if(e.paused!==undefined)document.body.classList.toggle('paused',!!e.paused)}
 else if(e.type==='scene'){showScene(e.index)}
 else if(e.type==='cue'){at(e.at,function(){act(e.cue)})}
 else if(e.type==='caption'){at(e.at,function(){caption(e.text,e.ms||2500)})}
 else if(e.type==='pause'){document.body.classList.toggle('paused',!!e.paused)}
 else if(e.type==='voice'){ptr.classList.toggle('thinking',e.state==='thinking'||e.state==='checking');if(e.state!=='idle')showPointer()}
 else if(e.type==='hush'){timers.forEach(clearTimeout);timers=[];captionEl.classList.remove('on')}
 else if(e.type==='browser-page'){if(e.url!==browser.url&&browser.url!==undefined)zoomTo(null);browser.url=e.url;browser.els=e.elements||[];drawEls()}
 else if(e.type==='browser-state'){browser.live=!!e.live;browser.note=e.text||'';if(!e.live)browser.pic=null;drawBrowser()}
}
// The owner's browser tab: pictures stream in, and invisible boxes over them carry the ids cues aim at.
var browser={live:false,note:'',els:[],pic:null,seq:0,shown:0};
function browserEl(){return sceneEl&&sceneEl.classList.contains('browser')?sceneEl:null}
function drawBrowser(){var b=browserEl();if(!b)return;b.classList.toggle('live',browser.live&&!!browser.pic);
 var note=b.querySelector('.note');if(note&&browser.note)note.textContent=browser.note;
 paint();drawEls()}
// Each picture is decoded off screen and painted onto one canvas, so the page never blinks between
// frames, and a late frame never replaces a newer one.
function paint(){var b=browserEl(),c=b&&b.querySelector('canvas.shot'),pic=browser.pic;if(!c||!pic)return;
 var g=c.getContext('2d'),w=pic.width,h=pic.height,s=Math.min(c.width/w,c.height/h),dw=w*s,dh=h*s;
 if(dw<c.width||dh<c.height){g.fillStyle='#0e0e14';g.fillRect(0,0,c.width,c.height)}
 g.imageSmoothingQuality='high';g.drawImage(pic,(c.width-dw)/2,(c.height-dh)/2,dw,dh)}
function drawEls(){var b=browserEl();if(!b)return;var box=b.querySelector('.els'),html='';
 browser.els.forEach(function(e){html+='<div data-el="'+String(e.id).replace(/[^a-z0-9]/gi,'')+'" style="left:'+(+e.x)+'px;top:'+(+e.y)+'px;width:'+(+e.w)+'px;height:'+(+e.h)+'px"></div>'});box.innerHTML=html}
function frameBytes(buf){
 var v=new DataView(buf),n=v.getUint32(0);if(n>512||4+n>=buf.byteLength)return;
 var blob=new Blob([buf.slice(4+n)],{type:'image/jpeg'}),seq=++browser.seq;
 function show(pic){if(seq<browser.shown){if(pic.close)pic.close();return}
  var old=browser.pic;browser.shown=seq;browser.pic=pic;browser.live=true;
  var b=browserEl();if(b)b.classList.add('live');paint();if(old&&old.close)old.close()}
 if(window.createImageBitmap){createImageBitmap(blob).then(show,function(){});return}
 var url=URL.createObjectURL(blob),img=new Image();img.onload=function(){show(img);URL.revokeObjectURL(url)};img.src=url;
}
window.stage={apply:apply,act:act,pos:function(){return pos}};
requestAnimationFrame(frame);
var initial=document.getElementById('initial');if(initial){try{apply(JSON.parse(initial.textContent))}catch(_){}}
var liveUrl=document.body.dataset.live,tries=0;
function connect(){
 var ws=new WebSocket(liveUrl),ping=null;ws.binaryType='arraybuffer';
 ws.onopen=function(){tries=0;ping=setInterval(function(){try{ws.send('ping')}catch(_){}},20000)};
 ws.onmessage=function(m){if(typeof m.data!=='string'){frameBytes(m.data);return}if(m.data==='pong')return;try{apply(JSON.parse(m.data))}catch(_){}};
 ws.onclose=function(){clearInterval(ping);setTimeout(connect,Math.min(8000,500*Math.pow(2,tries++)))};
}
if(liveUrl)connect();
`

const POINTER_SVG = (id: string) =>
  `<svg width="30" height="34" viewBox="0 0 30 34" aria-hidden="true"><path id="${id}" d="M3.2 2.6c0-1.2 1.3-1.9 2.3-1.2l21 14.1c1.1.7.8 2.4-.5 2.7l-8.6 1.9c-.5.1-.9.4-1.2.9l-4.6 8.2c-.6 1.1-2.3.9-2.6-.3L3.2 2.6z" fill="var(--c)" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/></svg>`

/** The Stage page; every name and color is escaped or checked before it is written in. */
export function stagePage(view: StageView): Response {
  const color = BRAND_PINK
  const name = escapeHtml(view.name)
  const initial =
    view.initial === undefined ? '' : JSON.stringify(view.initial).replace(/</g, '\\u003c')
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${name}</title>
<style>@font-face{font-family:Outfit;src:url(${escapeHtml(view.fontUrl)}) format('woff2');font-weight:100 900}
@font-face{font-family:Mono;src:url(${escapeHtml(view.monoUrl)}) format('woff2');font-weight:100 900}
:root{--c:${color}}${STYLE}</style></head>
<body${view.liveUrl ? ` data-live="${escapeHtml(view.liveUrl)}"` : ''}>
<div class="bar"><div class="who">${
    view.avatarUrl
      ? `<img src="${escapeHtml(view.avatarUrl)}" alt="">`
      : `<span class="mono">${escapeHtml(view.name.slice(0, 1).toUpperCase())}</span>`
  }<span>${name} is presenting</span><span class="live"></span></div><div class="chapters"></div>${
    view.showMark ? `<div class="mark">${escapeHtml(view.productName)}</div>` : ''
  }</div>
<div class="card"><div class="camera"></div></div>
<div id="spot"></div><svg id="ink" width="1280" height="720"></svg>
<div class="ptr ghost" id="g2">${POINTER_SVG('p2')}</div><div class="ptr ghost" id="g1">${POINTER_SVG('p1')}</div>
<div class="ptr" id="ptr"><span class="halo"></span>${POINTER_SVG('p0')}<span class="tag">${name}</span></div>
<div class="caption"></div><div class="paused">Paused</div>
${initial ? `<script type="application/json" id="initial">${initial}</script>` : ''}
<script>${SCRIPT}</script></body></html>`
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy':
        "default-src 'none'; img-src https: data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src 'self'; connect-src 'self' wss: https:; base-uri 'none'; form-action 'none'"
    }
  })
}
