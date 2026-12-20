// A colleague's face, brought to life on its tile: the picture is read once to find its face screen,
// eyes and mouth, then the mouth opens with the voice, the eyes blink now and then, and the head (the
// part above the tentacles) tilts and nods a little while the tentacles stay planted. Every built-in
// octopus (and the generated ones, which follow the same style) has a dark face screen with light
// eyes and a light mouth line; a picture without one keeps still, and only the voice bars move.
// Plain ES5-style script: it runs in the bot's browser with nothing loaded around it.

export const FACE_SCRIPT = `
function findFace(data,w,h){
 var S=2,gw=Math.floor(w/S),gh=Math.floor(h/S),n=gw*gh,kind=new Uint8Array(n);
 for(var y=0;y<gh;y++)for(var x=0;x<gw;x++){
  var i=((y*S)*w+x*S)*4,r=data[i],g=data[i+1],b=data[i+2],a=data[i+3];
  if(a<200)continue;
  var mx=Math.max(r,g,b),mn=Math.min(r,g,b);
  if(mx<70)kind[y*gw+x]=1;else if(mn>150&&mx-mn<70)kind[y*gw+x]=2;else if(r>170&&r-g>50&&r-b>20)kind[y*gw+x]=3;
 }
 function parts(want,x0,y0,x1,y1){
  var seen=new Uint8Array(n),out=[],stack=[];
  for(var y=y0;y<y1;y++)for(var x=x0;x<x1;x++){
   var s=y*gw+x;if(seen[s]||kind[s]!==want)continue;
   var c={n:0,x0:x,y0:y,x1:x,y1:y,edge:false,kind:want};seen[s]=1;stack.push(s);
   while(stack.length){
    var p=stack.pop(),px=p%gw,py=(p-px)/gw;c.n++;
    if(px<c.x0)c.x0=px;if(px>c.x1)c.x1=px;if(py<c.y0)c.y0=py;if(py>c.y1)c.y1=py;
    if(px===x0||py===y0||px===x1-1||py===y1-1)c.edge=true;
    var nb=[p-1,p+1,p-gw,p+gw];
    for(var k=0;k<4;k++){var q=nb[k],qx=q%gw,qy=(q-qx)/gw;
     if(q<0||q>=n||seen[q]||kind[q]!==want||Math.abs(qx-px)>1||qx<x0||qx>=x1||qy<y0||qy>=y1)continue;
     seen[q]=1;stack.push(q)}
   }
   out.push(c);
  }
  return out.sort(function(a,b){return b.n-a.n});
 }
 var screens=parts(1,0,0,gw,gh).filter(function(c){return !c.edge&&c.n>n*.03});
 if(!screens.length)return null;
 var sc=screens[0];
 var lights=parts(2,sc.x0,sc.y0,sc.x1+1,sc.y1+1).filter(function(c){return !c.edge&&c.n>=4});
 if(lights.length<3)return null;
 var eyes=lights.slice(0,2).sort(function(a,b){return a.x0-b.x0});
 var ey=(eyes[0].y0+eyes[0].y1+eyes[1].y0+eyes[1].y1)/4,el=(eyes[0].x0+eyes[0].x1)/2,er=(eyes[1].x0+eyes[1].x1)/2;
 if(Math.abs((eyes[0].y0+eyes[0].y1)/2-(eyes[1].y0+eyes[1].y1)/2)>(sc.y1-sc.y0)*.2)return null;
 var mouth=null,pinks=parts(3,sc.x0,sc.y0,sc.x1+1,sc.y1+1).filter(function(c){return !c.edge&&c.n>=3});
 var cands=lights.slice(2).concat(pinks).sort(function(a,b){return b.n-a.n});
 for(var j=0;j<cands.length;j++){var m=cands[j],mcx=(m.x0+m.x1)/2,mcy=(m.y0+m.y1)/2;
  if(mcy>ey&&mcx>el&&mcx<er&&m.x1-m.x0>=m.y1-m.y0){mouth=m;break}}
 if(!mouth)return null;
 function box(c){return{x:c.x0*S,y:c.y0*S,w:(c.x1-c.x0+1)*S,h:(c.y1-c.y0+1)*S}}
 function avg(c,want){var r=0,g=0,b=0,k=0;
  for(var y=c.y0;y<=c.y1;y++)for(var x=c.x0;x<=c.x1;x++){if(kind[y*gw+x]!==want)continue;var i=((y*S)*w+x*S)*4;r+=data[i];g+=data[i+1];b+=data[i+2];k++}
  return k?'rgb('+Math.round(r/k)+','+Math.round(g/k)+','+Math.round(b/k)+')':null}
 function ring(c){return{x0:Math.max(sc.x0,c.x0-5),y0:Math.max(sc.y0,c.y0-5),x1:Math.min(sc.x1,c.x1+5),y1:Math.min(sc.y1,c.y1+5)}}
 var ink=avg(eyes[0],2)||'rgb(246,240,226)';
 return{screen:box(sc),ink:ink,mouthInk:avg(mouth,mouth.kind)||ink,mouth:box(mouth),mouthScreen:avg(ring(mouth),1)||'rgb(16,16,22)',
  eyes:[box(eyes[0]),box(eyes[1])],eyeScreens:[avg(ring(eyes[0]),1)||'rgb(16,16,22)',avg(ring(eyes[1]),1)||'rgb(16,16,22)']};
}
function rounded(ctx,x,y,w,h,r){r=Math.min(r,w/2,h/2);ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath()}
function patch(ctx,b,k,pad,color){ctx.save();ctx.filter='blur('+(3.5*k).toFixed(1)+'px)';ctx.fillStyle=color;
 rounded(ctx,(b.x-pad)*k,(b.y-pad)*k,(b.w+pad*2)*k,(b.h+pad*2)*k,(Math.min(b.w,b.h)/2+pad)*k);ctx.fill();ctx.restore()}
function mouthShape(ctx,cx,top,w,h){ctx.beginPath();ctx.moveTo(cx-w/2,top);
 ctx.quadraticCurveTo(cx,top+h*.1,cx+w/2,top);ctx.ellipse(cx,top,w/2,h,0,0,Math.PI);ctx.closePath()}
function drawFeatures(ctx,img,face,open,blink){
 ctx.clearRect(0,0,ctx.canvas.width,ctx.canvas.height);
 ctx.drawImage(img,0,0,ctx.canvas.width,ctx.canvas.height);
 if(!face)return;
 var k=ctx.canvas.width/face.size;
 if(open>.04){
  var m=face.mouth,cx=(m.x+m.w/2)*k,top=(m.y+m.h*.15)*k,w=m.w*k*(1+.3*open),h=Math.max(m.h*k*.8,m.w*k*1.05*open);
  patch(ctx,m,k,4,face.mouthScreen);
  mouthShape(ctx,cx,top,w,h);ctx.fillStyle=face.mouthInk;ctx.fill();
  var rim=Math.max(2*k,w*.11);
  if(h>rim*2.6){var iw=w-rim*2,ih=h-rim*1.6,it=top+rim*.7;
   ctx.save();mouthShape(ctx,cx,it,iw,ih);ctx.fillStyle='#3a1420';ctx.fill();ctx.clip();
   ctx.fillStyle='#ff7f95';ctx.beginPath();ctx.ellipse(cx,it+ih,iw*.36,ih*.42,0,0,Math.PI*2);ctx.fill();ctx.restore()}
 }
 if(blink>0){
  for(var e=0;e<2;e++){var b=face.eyes[e];
   patch(ctx,b,k,4,face.eyeScreens[e]);
   ctx.strokeStyle=face.ink;ctx.lineWidth=Math.max(3,b.h*k*.14);ctx.lineCap='round';ctx.beginPath();
   var ly=(b.y+b.h*.6)*k;ctx.moveTo((b.x+b.w*.12)*k,ly);ctx.quadraticCurveTo((b.x+b.w/2)*k,ly+b.h*k*.16,(b.x+b.w*.88)*k,ly);ctx.stroke()}
 }
}
// Where the head meets the tentacles: from the bottom of the face screen to a little below it. The head
// above turns as one piece; through the neck the turn fades out row by row, so the tentacles below stay
// planted and every row of the picture is drawn once (no seam, no doubled edge).
function rigLayers(art,face,size){
 var k=size/face.size,s=face.screen,c=document.createElement('canvas');c.width=c.height=size;
 return{face:c,x:(s.x+s.w/2)*k,top:Math.round((s.y+s.h*1.02)*k),bottom:Math.round((s.y+s.h*1.6)*k)};
}
// The picture with its face drawn on, and the head turned by pose {rot (degrees), y (picture pixels)}
// about the neck. Without a face (or a rig) the picture is drawn as it is.
function drawFace(ctx,img,face,open,blink,pose,rig){
 if(!face||!rig||!pose){drawFeatures(ctx,img,face,open,blink);return}
 var W=ctx.canvas.width,k=W/face.size,src=rig.face,top=rig.top,bot=rig.bottom;
 drawFeatures(src.getContext('2d'),img,face,open,blink);
 ctx.clearRect(0,0,W,W);ctx.imageSmoothingQuality='high';
 function turned(w,y0,h){ctx.save();ctx.translate(rig.x,bot+pose.y*k*w);ctx.rotate(pose.rot*w*Math.PI/180);ctx.translate(-rig.x,-bot);
  ctx.drawImage(src,0,y0,W,h,0,y0,W,h);ctx.restore()}
 ctx.drawImage(src,0,bot,W,W-bot,0,bot,W,W-bot);
 // Bottom up, each strip a little taller than its step, so its soft edges land on rows already drawn.
 for(var y=bot-2;y>=top;y-=2){var f=(y+1-top)/(bot-top),w=1-f*f*(3-2*f);turned(w,y,5)}
 turned(1,0,top+4);
}
`
