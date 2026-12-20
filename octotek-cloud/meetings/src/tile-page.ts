// The page a colleague's bot shows as its camera (1280x720 at 15 fps, which the call then compresses):
// its picture, alive. The mouth moves with its voice and the eyes blink; only the head moves, a little:
// it nods and tilts with its words, cocks to listen and to think, and looks down at the keyboard while
// it checks something. The tentacles stay planted and the picture never bounces or stretches. The status
// shows when people talk and when it is thinking or checking something, and a caption shows what it
// says. Drawn for video: one flat background, the picture pixel-aligned, small smooth head motion.
import { CUTOUT_SCRIPT } from './tile-cutout'
import { FACE_SCRIPT } from './tile-face'

export type TileView = {
  name: string
  role: string
  color: string
  productName: string
  avatarUrl: string | null
  liveUrl: string
  fontUrl: string
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
}

const SAFE_COLOR = /^#[0-9a-f]{6}$/i

const STYLE = `
*{box-sizing:border-box;margin:0}
html,body{width:1280px;height:720px;overflow:hidden;font-family:Outfit,system-ui,sans-serif;color:#f6f4fa}
body{background:radial-gradient(ellipse 760px 600px at 50% 44%,color-mix(in srgb,var(--c) 30%,#181822) 0%,color-mix(in srgb,var(--c) 16%,#12121a) 70%)}
.shadow{position:absolute;left:50%;top:560px;width:300px;height:44px;margin-left:-150px;border-radius:50%;background:radial-gradient(closest-side,rgba(0,0,0,.42),rgba(0,0,0,0));opacity:0}
body.cut .shadow{opacity:1}
.avatar{position:absolute;left:50%;top:50%;width:600px;height:600px;margin:-330px 0 0 -300px}
.avatar canvas,.avatar .initial{display:block;width:600px;height:600px}
.initial{border-radius:50%;display:grid;place-items:center;font-size:240px;font-weight:700;background:var(--c)}
.pill{position:absolute;top:32px;right:36px;display:flex;align-items:center;gap:12px;padding:12px 24px 12px 20px;
 border-radius:999px;background:#1d1d27;border:2px solid rgba(255,255,255,.12);font-size:26px;font-weight:600}
.dot{width:14px;height:14px;border-radius:50%;background:#ff4d6d}
body.thinking .dot,body.checking .dot{background:#ffc24b}
body.speaking .dot{background:#5be49b}
.plate{position:absolute;left:40px;bottom:34px;display:flex;flex-direction:column;gap:2px;padding:14px 26px 16px;border-radius:20px;background:#1d1d27}
.plate b{font-size:44px;font-weight:700;letter-spacing:-.01em;line-height:1.1}
.plate span{font-size:25px;font-weight:500;color:#c9c6d6}
.bars{position:absolute;right:44px;bottom:46px;display:flex;gap:8px;align-items:flex-end;height:46px;opacity:0}
.bars i{display:block;width:10px;border-radius:5px;background:#5be49b;height:10px}
body.speaking .bars{opacity:1}
.think{position:absolute;left:50%;top:40px;transform:translateX(-50%);display:flex;gap:14px;opacity:0}
.think i{width:18px;height:18px;border-radius:50%;background:#fff;opacity:.3}
body.thinking .think,body.checking .think{opacity:1}
body.thinking .think i,body.checking .think i{animation:think 1.2s ease-in-out infinite}
.think i:nth-child(2){animation-delay:.2s}.think i:nth-child(3){animation-delay:.4s}
.caption{position:absolute;left:50%;bottom:30px;transform:translateX(-50%);width:max-content;max-width:500px;padding:12px 24px;border-radius:20px;
 background:#1d1d27;border:2px solid rgba(255,255,255,.1);font-size:25px;line-height:1.3;font-weight:500;text-align:center;opacity:0}
body.captioned .caption{opacity:1}
body.away .avatar{opacity:.55;filter:saturate(.4)}
.desk{position:absolute;left:50%;bottom:28px;width:520px;margin-left:-260px;perspective:700px;opacity:0;transform:translateY(60px);transition:opacity .35s ease,transform .45s cubic-bezier(.2,1.4,.4,1)}
body.checking .desk{opacity:1;transform:translateY(0)}
.keyboard{display:grid;grid-template-columns:repeat(13,1fr);gap:7px;padding:16px 18px 18px;border-radius:22px;background:#262633;border:3px solid #3a3a4a;transform:rotateX(48deg);transform-origin:50% 100%}
.keyboard i{height:26px;border-radius:7px;background:#3d3d4f;transition:background .09s linear,transform .09s linear}
.keyboard i.s{grid-column:span 5}
.keyboard i.on{background:var(--c);transform:translateY(3px)}
body.checking.captioned .caption{bottom:190px}
@keyframes think{0%,100%{opacity:.3}50%{opacity:1}}
`

// Plain ES5-style script: it runs in the bot's browser with nothing loaded around it.
const SCRIPT = `
var body=document.body,canvas=document.querySelector('.avatar canvas'),bars=[].slice.call(document.querySelectorAll('.bars i'));
var statusEl=document.getElementById('status'),captionEl=document.querySelector('.caption');
var quiet=null,speakers={},tries=0,inCall=false,thinking=false,voice='idle';
var audio=null,analyser=null,levels=null,wave=null,peak=.05,playing=[],endsAt=0,captionTimer=null;
var face=null,picture=null,art=null,rig=null,shadowEl=document.querySelector('.shadow'),shown='',drawnAt=0,blinkAt=Date.now()+2500,mouthOpen=0;
var keys=[].slice.call(document.querySelectorAll('.keyboard i')),typedAt=0;
var pose={lean:0,tilt:0,talk:0,nod:0,type:0},head={rot:0,y:0};
function label(){statusEl.textContent=!inCall?statusEl.dataset.away:body.classList.contains('speaking')?'Speaking':body.classList.contains('checking')?'Checking':thinking?'Thinking':body.classList.contains('listening')?'Listening':'Taking notes'}
// The character drawn on its own layer, its picture's background taken out; the face is found on the
// picture as it was, and its shadow put where it stands.
if(canvas){picture=new Image();picture.onload=function(){
 try{var layer=layers(picture,512);art=layer.canvas;
  face=findFace(layer.original,512,512);if(face){face.size=512;if(layer.mode!=='whole')rig=rigLayers(art,face,canvas.width)}
  var b=layer.box;if(shadowEl&&layer.mode!=='whole'){shadowEl.style.top=Math.round((b.y+b.h)*600-22)+'px';
   var sw=Math.round(Math.max(.3,b.w*.62)*600);shadowEl.style.width=sw+'px';shadowEl.style.marginLeft=Math.round((b.x+b.w/2)*600-300-sw/2)+'px';body.classList.add('cut')}
 }catch(_){art=picture;face=null;rig=null}
 shown=''};picture.src=canvas.dataset.src}
function listening(on){clearTimeout(quiet);if(on){body.classList.add('listening');label()}else{quiet=setTimeout(function(){body.classList.remove('listening');label()},1400)}}
function ensureAudio(){
 if(audio)return audio;
 var Ctx=window.AudioContext||window.webkitAudioContext;audio=new Ctx();
 analyser=audio.createAnalyser();analyser.fftSize=512;analyser.smoothingTimeConstant=.5;wave=new Float32Array(analyser.fftSize);analyser.connect(audio.destination);
 levels=new Uint8Array(analyser.frequencyBinCount);return audio;
}
function bytes(b64){var s=atob(b64),out=new Uint8Array(s.length);for(var i=0;i<s.length;i++)out[i]=s.charCodeAt(i);return out.buffer}
function speaking(on){body.classList.toggle('speaking',on);if(!on){bars.forEach(function(b){b.style.height=''})}mood()}
// Between its sentences and until its answer is done, it still shows it is working on it.
function mood(){var quietNow=!playing.length;thinking=quietNow&&(voice==='thinking'||voice==='speaking');body.classList.toggle('thinking',thinking);body.classList.toggle('checking',quietNow&&voice==='checking');label()}
function say(e){
 var ctx=ensureAudio();if(ctx.state==='suspended')ctx.resume();
 ctx.decodeAudioData(bytes(e.audio)).then(function(buffer){
  var source=ctx.createBufferSource();source.buffer=buffer;source.connect(analyser);
  var at=Math.max(ctx.currentTime+.05,endsAt);source.start(at);endsAt=at+buffer.duration;playing.push(source);
  setTimeout(function(){caption(e.text,buffer.duration)},Math.max(0,(at-ctx.currentTime)*1000));
  source.onended=function(){playing=playing.filter(function(p){return p!==source});if(!playing.length){speaking(false);captionTimer=setTimeout(function(){body.classList.remove('captioned')},900)}};
  speaking(true);
 }).catch(function(){});
}
function caption(text,seconds){clearTimeout(captionTimer);captionEl.textContent=text;body.classList.add('captioned')}
function hush(){voice='idle';playing.forEach(function(p){try{p.stop()}catch(_){}});playing=[];endsAt=0;speaking(false);body.classList.remove('captioned')}
function frame(){
 requestAnimationFrame(frame);
 var now=Date.now();if(now-drawnAt<30)return;drawnAt=now;
 var target=0;
 if(analyser&&playing.length){
  analyser.getByteFrequencyData(levels);analyser.getFloatTimeDomainData(wave);
  var sq=0;for(var i=0;i<wave.length;i++)sq+=wave[i]*wave[i];var rms=Math.sqrt(sq/wave.length);
  // Loudness against the voice's own recent peak, so every voice opens fully on its stressed syllables.
  peak=Math.max(rms,peak*.993,.02);target=rms<.012?0:Math.max(0,Math.min(1,(rms/peak-.2)/.7));
  bars.forEach(function(b,k){var v=levels[4+k*7]/255;b.style.height=(10+v*34).toFixed(0)+'px'});
 }
 // Opens fast and closes a little slower, like a mouth; the video only changes when the face does.
 mouthOpen+=(target-mouthOpen)*(target>mouthOpen?.6:.35);if(mouthOpen<.03)mouthOpen=0;
 var blink=0;
 if(inCall&&now>=blinkAt){blink=1;if(now>=blinkAt+140){blinkAt=now+2800+Math.random()*3600;blink=0}}
 moveHead(now);
 // The video only changes when the face or the head does.
 var open=Math.round(mouthOpen*12)/12,key=open+'|'+blink+'|'+head.rot.toFixed(2)+'|'+head.y.toFixed(1);
 if(canvas&&art&&key!==shown){drawFace(canvas.getContext('2d'),art,face,open,blink,rig?head:null,rig);shown=key}
}
requestAnimationFrame(frame);
// Only the head moves, about where it meets the tentacles, and only a little: a slow drift while idle,
// small nods on its stressed words and an easy side to side tilt while it talks, cocked to one side
// while it listens, to the other while it thinks, and down at the keyboard while it checks something.
function moveHead(now){
 var t=now/1000,ease=function(k,to,rate){pose[k]+=(to-pose[k])*rate};
 var talking=playing.length>0,checkingNow=body.classList.contains('checking'),hearing=body.classList.contains('listening');
 var typing=checkingNow&&!talking;
 ease('lean',hearing&&!talking?1:0,.05);
 ease('tilt',thinking&&!talking?1:0,.05);
 ease('type',typing?1:0,.07);
 ease('talk',talking?1:0,.06);
 ease('nod',mouthOpen,.22);
 typeKeys(now,typing);
 var drift=Math.sin(t*2*Math.PI/7.3)*.45+Math.sin(t*2*Math.PI/4.1)*.2,float=Math.sin(t*2*Math.PI/4.6)*.8;
 var chat=Math.sin(t*1.9)*1.1+Math.sin(t*3.1+1.3)*.5;
 var rot=drift*(1-pose.talk*.5)+pose.talk*chat+pose.lean*2.2-pose.tilt*2.6;
 var y=float*(1-pose.type)-pose.nod*pose.talk*3.2+pose.type*(4+Math.abs(Math.sin(t*6))*1.2)+pose.tilt*-1.5;
 head.rot=Math.max(-2.8,Math.min(2.8,rot));head.y=Math.max(-5,Math.min(6,y));
}
// Hands busy on the keyboard while it looks something up: a few keys at a time, fast, like typing.
function typeKeys(now,on){
 if(!keys.length)return;
 if(!on){if(typedAt){keys.forEach(function(k){k.classList.remove('on')});typedAt=0}return}
 if(now-typedAt<90)return;typedAt=now;
 keys.forEach(function(k){if(Math.random()<.5)k.classList.remove('on')});
 var n=1+Math.floor(Math.random()*2);for(var i=0;i<n;i++){keys[Math.floor(Math.random()*keys.length)].classList.add('on')}
}
function onEvent(e){
 if(e.type==='speaking'){if(e.speaking){speakers[e.speaker]=1}else{delete speakers[e.speaker]}listening(Object.keys(speakers).length>0)}
 else if(e.type==='partial'){listening(true);listening(false)}
 else if(e.type==='voice'){voice=e.state;mood()}
 else if(e.type==='say'&&e.audio){say(e)}
 else if(e.type==='hush'){hush()}
 else if(e.type==='meeting'&&e.meeting){var s=e.meeting.state;inCall=s==='in_call';statusEl.dataset.away=s==='waiting_room'?'Waiting to be let in':'Joining';body.classList.toggle('away',!inCall);label()}
}
function connect(){
 var ws;try{ws=new WebSocket(CONFIG.live)}catch(_){return retry()}
 ws.onopen=function(){tries=0};
 ws.onmessage=function(m){try{onEvent(JSON.parse(m.data))}catch(_){}};
 ws.onclose=retry;
}
function retry(){tries++;setTimeout(connect,Math.min(15000,500*Math.pow(2,tries)))}
connect();
`

export function tilePage(view: TileView): Response {
  const color = SAFE_COLOR.test(view.color) ? view.color : '#ff5c8a'
  const initial = escapeHtml((view.name.trim()[0] ?? '?').toUpperCase())
  const config = JSON.stringify({ live: view.liveUrl }).replace(/</g, '\\u003c')
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=1280,height=720">
<title>${escapeHtml(view.name)}</title>
<style>
@font-face{font-family:Outfit;src:url(${escapeHtml(view.fontUrl)}) format("woff2");font-weight:300 800;font-display:block}
:root{--c:${color}}
${STYLE}
</style></head><body>
<div class="think"><i></i><i></i><i></i></div>
<div class="avatar"><div class="shadow"></div>${
    view.avatarUrl
      ? `<canvas width="600" height="600" data-src="${escapeHtml(view.avatarUrl)}"></canvas>`
      : `<div class="initial">${initial}</div>`
  }</div>
<div class="desk"><div class="keyboard"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i class="s"></i><i></i><i></i><i></i><i></i></div></div>
<div class="pill"><span class="dot"></span><span id="status" data-away="Joining">Joining</span></div>
<div class="caption"></div>
<div class="plate"><b>${escapeHtml(view.name)}</b><span>${escapeHtml([view.role, view.productName].filter(Boolean).join(' · '))}</span></div>
<div class="bars"><i></i><i></i><i></i><i></i></div>
<script>
(function(){var CONFIG=${config};${CUTOUT_SCRIPT}${FACE_SCRIPT}${SCRIPT}})();
</script></body></html>`
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'content-security-policy':
        "default-src 'none'; img-src 'self' data:; font-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self' wss: ; base-uri 'none'"
    }
  })
}
