// Side-view arcade presentation. Combat and every impact come from engine state.
import { ACTIONS, BOUNDS } from './engine.mjs';

const PALETTES = [
  { accent:'#71e9ff', light:'#d4faff', glow:'#33cafa', skin:'#c5a794', skinLight:'#ebc6a9', skinDark:'#826a62', jacket:'#b8d7dc', jacketLight:'#f1f5ed', jacketDark:'#45616c', shirt:'#183849', pants:'#202e42', pantsLight:'#43536b', pantsDark:'#121c2c', boot:'#152331', hair:'#e0ebe8', hairDark:'#738b91', trim:'#159eb8' },
  { accent:'#ffa965', light:'#ffe9bd', glow:'#ff683f', skin:'#d9a786', skinLight:'#f4cba3', skinDark:'#8f5a4b', jacket:'#c54a35', jacketLight:'#f67c4e', jacketDark:'#612930', shirt:'#342d3b', pants:'#332f3e', pantsLight:'#67505a', pantsDark:'#1b1b2b', boot:'#251f30', hair:'#292430', hairDark:'#10131f', trim:'#fda55e' },
];
const ATTACKS=new Set(['jab','heavy','kick','sweep','dash','airkick','uppercut','special','throw']);
const GUARDS=new Set(['guard','crouchGuard']);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const ease=t=>1-Math.pow(1-clamp(t,0,1),3);
const hash=n=>{const x=Math.sin(n*127.1+311.7)*43758.5453;return x-Math.floor(x);};
const now=state=>Number.isFinite(state.visualTime)?state.visualTime:state.time;
const eventTime=event=>Number.isFinite(event.visualTime)?event.visualTime:event.time;
function recentEvent(state,predicate,window=.5){
  const t=now(state),events=state.events||[];
  for(let i=events.length-1;i>=0;i--){const e=events[i],age=t-eventTime(e);if(age>=0&&age<=window&&predicate(e))return e;}
  return null;
}
function poseEvent(state,predicate,window=.7){
  const events=state.events||[];
  for(let i=events.length-1;i>=0;i--){const e=events[i],age=(state.poseTime??state.time)-e.time;if(age>=0&&age<=window&&predicate(e))return e;}
  return null;
}
const projectX=x=>500+(x-500)*.94;
const FLOOR=493;
const pt=(x,y)=>({x,y});
function path(ctx,points,close=true){ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));if(close)ctx.closePath();}
function polygon(ctx,points,fill,stroke,width=1){path(ctx,points);if(fill){ctx.fillStyle=fill;ctx.fill();}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke();}}
function line(ctx,a,b,color,width=1){ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();}
function ellipse(ctx,x,y,rx,ry,fill,stroke,width=1){ctx.beginPath();ctx.ellipse(x,y,Math.max(.1,rx),Math.max(.1,ry),0,0,Math.PI*2);if(fill){ctx.fillStyle=fill;ctx.fill();}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke();}}
function rounded(ctx,x,y,w,h,r){ctx.beginPath();ctx.roundRect(x,y,w,h,r);}
function glowLine(ctx,a,b,color,width=2,blur=12){ctx.save();ctx.shadowColor=color;ctx.shadowBlur=blur;line(ctx,a,b,color,width);ctx.restore();}
function beam(ctx,a,b,r1,r2,fill,shade,highlight){
  const length=Math.hypot(b.x-a.x,b.y-a.y)||1,nx=-(b.y-a.y)/length,ny=(b.x-a.x)/length;
  polygon(ctx,[pt(a.x+nx*r1,a.y+ny*r1),pt(b.x+nx*r2,b.y+ny*r2),pt(b.x-nx*r2,b.y-ny*r2),pt(a.x-nx*r1,a.y-ny*r1)],fill,'#111822',1.8);
  polygon(ctx,[pt(a.x+nx*r1,a.y+ny*r1),pt(b.x+nx*r2,b.y+ny*r2),pt(b.x+nx*r2*.35,b.y+ny*r2*.35),pt(a.x+nx*r1*.35,a.y+ny*r1*.35)],shade);
  if(highlight)line(ctx,pt(a.x-nx*r1*.66,a.y-ny*r1*.66),pt(b.x-nx*r2*.6,b.y-ny*r2*.6),highlight,1.3);
}
function strokeArc(ctx,x,y,rx,ry,start,end,color,width,alpha=1){ctx.save();ctx.globalAlpha*=alpha;ctx.beginPath();ctx.ellipse(x,y,rx,ry,0,start,end);ctx.lineWidth=width;ctx.strokeStyle=color;ctx.stroke();ctx.restore();}
function basePose(t,id){
  const bob=Math.sin(t*5.2+id)*1.3;
  return {head:pt(8,-191+bob),neck:pt(0,-172+bob),chest:pt(-7,-146+bob),hip:pt(-12,-99+bob),
    backShoulder:pt(-15,-155+bob),backElbow:pt(-30,-125+bob),backHand:pt(3,-133+bob),
    frontShoulder:pt(8,-154+bob),frontElbow:pt(26,-126+bob),frontHand:pt(44,-153+bob),
    backHip:pt(-22,-99+bob),backKnee:pt(-42,-53),backAnkle:pt(-57,-10),
    frontHip:pt(2,-97+bob),frontKnee:pt(29,-55),frontAnkle:pt(47,-10),tilt:0,headTilt:0};
}
function blendPose(p,target,t){for(const [k,v]of Object.entries(target)){if(v&&typeof v==='object')p[k]=pt(lerp(p[k].x,v.x,t),lerp(p[k].y,v.y,t));else p[k]=lerp(p[k]||0,v,t);}return p;}

function fighterPose(f,state){
  // Pose uses combat time: a hitstop freezes the bodies while particles continue.
  const t=state.poseTime??state.time,p=basePose(t,f.id);const phase=f.phase||'idle';const a=f.action||'idle';
  const prog=clamp(f.phaseProgress??0,0,1);
  const drive=phase==='windup'?-ease(prog)*.35:phase==='active'?.82+.18*Math.sin(prog*Math.PI):phase==='recovery'?Math.pow(1-prog,2):0;
  const defensive=phase==='windup'?ease(prog):phase==='recovery'?Math.pow(1-prog,2):1;
  const movement=['move','retreat','strafe'].includes(a);
  if(movement){
    const back=a!=='move',c=Math.sin(t*(back?11:13)),speed=back?-1:1;
    p.backKnee=pt(-24-c*17,-54+Math.max(0,c)*9);p.backAnkle=pt(-18-c*34,-10-Math.max(0,c)*14);
    p.frontKnee=pt(15+c*17,-54+Math.max(0,-c)*9);p.frontAnkle=pt(22+c*34,-10-Math.max(0,-c)*14);
    p.head.x+=speed*9;p.chest.x+=speed*6;p.hip.x+=speed*3;
    p.frontHand=pt(back?31:44,-157+c*3);p.backHand=pt(back?-4:3,-145-c*4);
    if(back){p.frontElbow.x-=6;p.headTilt=-.09;}
  }
  if(a==='jab'||a==='dash'){
    const power=a==='dash'?1.06:1;
    if(drive<0)blendPose(p,{head:pt(-7,-194),chest:pt(-19,-147),frontElbow:pt(-3,-135),frontHand:pt(9,-158),backHand:pt(-9,-166),frontAnkle:pt(41,-10)},-drive*2);
    else blendPose(p,{head:pt(26,-185),chest:pt(8,-143),hip:pt(-2,-95),frontShoulder:pt(25,-150),frontElbow:pt(65*power,-150),frontHand:pt(105*power,-146),backShoulder:pt(-1,-150),backElbow:pt(-20,-127),backHand:pt(22,-168),frontKnee:pt(45,-51),frontAnkle:pt(68,-10),backAnkle:pt(-67,-10),headTilt:.12},drive);
  }
  if(a==='heavy'){
    // Overhead hammer: the raised rear arm telegraphs the crouch-guard answer.
    if(drive<0)blendPose(p,{head:pt(-12,-187),chest:pt(-18,-140),hip:pt(-18,-93),backShoulder:pt(-28,-158),backElbow:pt(-39,-205),backHand:pt(-11,-247),frontHand:pt(17,-173),frontKnee:pt(35,-51)},-drive*2.7);
    else blendPose(p,{head:pt(22,-167),chest:pt(13,-125),hip:pt(6,-84),backShoulder:pt(13,-143),backElbow:pt(61,-157),backHand:pt(109,-105),frontShoulder:pt(0,-135),frontElbow:pt(7,-110),frontHand:pt(27,-146),backHip:pt(-7,-84),backKnee:pt(-33,-45),backAnkle:pt(-66,-10),frontHip:pt(19,-84),frontKnee:pt(54,-49),frontAnkle:pt(75,-10),headTilt:.22},drive);
  }
  if(a==='kick'||a==='airkick'){
    if(drive<0)blendPose(p,{frontKnee:pt(37,-109),frontAnkle:pt(25,-73),hip:pt(-17,-104),head:pt(-10,-201),frontHand:pt(20,-182)},-drive*2.7);
    else blendPose(p,{head:pt(-41,-187),neck:pt(-44,-170),chest:pt(-42,-146),hip:pt(-20,-103),frontHip:pt(-10,-103),frontKnee:pt(66,-120),frontAnkle:pt(139,-122),backHip:pt(-27,-103),backKnee:pt(-53,-53),backAnkle:pt(-67,-9),frontShoulder:pt(-26,-155),frontElbow:pt(0,-158),frontHand:pt(8,-184),backShoulder:pt(-50,-158),backElbow:pt(-76,-129),backHand:pt(-48,-106),headTilt:-.2},drive);
  }
  if(a==='sweep'){
    const v=phase==='windup'?ease(prog)*.8:phase==='active'?1:1-ease(prog);
    blendPose(p,{head:pt(-16,-109),neck:pt(-27,-89),chest:pt(-33,-71),hip:pt(-22,-40),frontHip:pt(-17,-39),frontKnee:pt(43,-31),frontAnkle:pt(111,-12),backHip:pt(-32,-40),backKnee:pt(-63,-26),backAnkle:pt(-23,-10),frontShoulder:pt(-13,-80),frontElbow:pt(8,-61),frontHand:pt(18,-86),backShoulder:pt(-43,-79),backElbow:pt(-61,-39),backHand:pt(-69,-9),headTilt:-.12},v);
  }
  if(a==='guard')blendPose(p,{head:pt(-5,-181),neck:pt(-10,-164),frontShoulder:pt(3,-147),frontElbow:pt(31,-146),frontHand:pt(31,-189),backShoulder:pt(-23,-151),backElbow:pt(-2,-133),backHand:pt(15,-169),chest:pt(-14,-138),hip:pt(-18,-90),frontKnee:pt(33,-50),frontAnkle:pt(50,-10)},defensive);
  if(a==='duck')blendPose(p,{head:pt(10,-136),neck:pt(0,-119),chest:pt(-13,-96),hip:pt(-28,-58),frontShoulder:pt(5,-108),frontElbow:pt(32,-104),frontHand:pt(36,-137),backShoulder:pt(-23,-105),backElbow:pt(-29,-77),backHand:pt(10,-109),frontHip:pt(-12,-60),frontKnee:pt(35,-51),frontAnkle:pt(26,-10),backHip:pt(-38,-60),backKnee:pt(-65,-25),backAnkle:pt(-21,-9)},defensive);
  if(a==='crouchGuard')blendPose(p,{head:pt(-8,-123),neck:pt(-17,-106),chest:pt(-24,-86),hip:pt(-32,-49),frontShoulder:pt(-5,-100),frontElbow:pt(27,-86),frontHand:pt(36,-45),backShoulder:pt(-37,-100),backElbow:pt(-4,-91),backHand:pt(16,-128),frontHip:pt(-16,-49),frontKnee:pt(34,-39),frontAnkle:pt(53,-10),backHip:pt(-42,-49),backKnee:pt(-60,-24),backAnkle:pt(-24,-10),headTilt:-.08},defensive);
  if(a==='dodge')blendPose(p,{head:pt(-42,-154),neck:pt(-48,-138),chest:pt(-45,-117),hip:pt(-18,-80),frontShoulder:pt(-28,-129),frontElbow:pt(-6,-107),frontHand:pt(5,-139),backShoulder:pt(-57,-130),backElbow:pt(-75,-108),backHand:pt(-40,-101),frontKnee:pt(33,-49),frontAnkle:pt(58,-10),backKnee:pt(-46,-43),backAnkle:pt(-76,-9),headTilt:-.32},phase==='recovery'?1-prog:phase==='windup'?ease(prog):1);
  if(a==='jump'&&f.z>2)blendPose(p,{head:pt(6,-188),frontKnee:pt(42,-105),frontAnkle:pt(11,-68),backKnee:pt(-46,-75),backAnkle:pt(-68,-55),frontElbow:pt(17,-150),frontHand:pt(21,-191),backElbow:pt(-36,-145),backHand:pt(-20,-175)},1);
  if(a==='airkick'&&f.z>2){p.backKnee.y-=27;p.backAnkle.y-=48;}
  if(a==='uppercut'){
    if(drive<0)blendPose(p,{head:pt(1,-144),chest:pt(-15,-99),hip:pt(-22,-62),frontShoulder:pt(5,-112),frontElbow:pt(1,-78),frontHand:pt(10,-88),frontKnee:pt(35,-50),backKnee:pt(-49,-32)},-drive*2.7);
    else blendPose(p,{head:pt(17,-190),chest:pt(4,-143),hip:pt(-6,-97),frontShoulder:pt(15,-158),frontElbow:pt(39,-202),frontHand:pt(56,-244),backElbow:pt(-28,-134),backHand:pt(3,-141),frontKnee:pt(24,-87),frontAnkle:pt(9,-49),backKnee:pt(-21,-51),backAnkle:pt(-42,-17)},drive);
  }
  if(a==='throw'){
    const reach=phase==='windup'?ease(prog)*.65:phase==='active'?1:Math.pow(1-prog,2);
    // Both open hands reach for the torso; a missed throw never plays a toss.
    blendPose(p,{head:pt(26,-167),neck:pt(15,-149),chest:pt(9,-129),hip:pt(-5,-79),frontShoulder:pt(26,-143),frontElbow:pt(58,-119),frontHand:pt(76,-132),backShoulder:pt(-7,-139),backElbow:pt(31,-151),backHand:pt(69,-164),frontHip:pt(8,-82),frontKnee:pt(48,-45),frontAnkle:pt(69,-10),backHip:pt(-18,-83),backKnee:pt(-40,-46),backAnkle:pt(-59,-10),headTilt:.16},reach);
    const landed=poseEvent(state,e=>e.actor===f.id&&e.action==='throw'&&e.type==='hit',.65);
    if(landed){
      const follow=ease(clamp((t-landed.time)/.18,0,1))*(phase==='recovery'?Math.max(.15,1-prog):1);
      blendPose(p,{head:pt(8,-157),neck:pt(-2,-141),chest:pt(-5,-118),hip:pt(5,-74),frontShoulder:pt(12,-132),frontElbow:pt(46,-90),frontHand:pt(81,-61),backShoulder:pt(-19,-131),backElbow:pt(31,-92),backHand:pt(64,-73),frontKnee:pt(55,-40),frontAnkle:pt(74,-10),backKnee:pt(-33,-48),backAnkle:pt(-59,-10),headTilt:.24},follow);
    }
  }
  if(a==='special'){
    if(phase==='windup')blendPose(p,{head:pt(-11,-187),chest:pt(-21,-141),frontShoulder:pt(-2,-150),frontElbow:pt(-21,-125),frontHand:pt(-48,-131),backElbow:pt(-58,-145),backHand:pt(-40,-152),frontKnee:pt(43,-53),backAnkle:pt(-68,-10)},ease(prog));
    else blendPose(p,{head:pt(17,-181),chest:pt(5,-135),hip:pt(3,-88),frontShoulder:pt(18,-144),frontElbow:pt(66,-145),frontHand:pt(117,-141),backShoulder:pt(-2,-141),backElbow:pt(39,-125),backHand:pt(93,-132),frontKnee:pt(54,-47),frontAnkle:pt(79,-10),backKnee:pt(-42,-49),backAnkle:pt(-78,-10),headTilt:.1},phase==='active'?1:Math.pow(1-prog,2));
  }
  const blocked=poseEvent(state,e=>e.type==='block'&&e.target===f.id,.24);
  if((f.hurtRemaining||0)>0&&blocked&&GUARDS.has(a)){
    // A successful guard stays closed; it must not look like a clean hit.
    const recoil=clamp(f.hurtRemaining*5,0,1)*7;
    for(const key of ['head','neck','chest','backShoulder','backElbow','backHand','frontShoulder','frontElbow','frontHand'])p[key].x-=recoil;
  }else if((f.hurtRemaining||0)>0){
    blendPose(p,{head:pt(-40,-188),neck:pt(-40,-167),chest:pt(-32,-138),hip:pt(-4,-95),frontShoulder:pt(-14,-150),frontElbow:pt(12,-127),frontHand:pt(26,-110),backShoulder:pt(-49,-146),backElbow:pt(-73,-122),backHand:pt(-79,-105),headTilt:-.48},clamp(f.hurtRemaining*5,.45,1));
  }
  if((f.knockdownRemaining||0)>0||f.hp<=0){
    const thrown=poseEvent(state,e=>e.type==='hit'&&e.target===f.id&&e.action==='throw',1.2);
    if(f.z>1){
      // Actual engine height and position still anchor the body throughout a toss.
      const turn=thrown?ease(clamp((t-thrown.time)/.35,0,1)):0;
      if(thrown)blendPose(p,{frontKnee:pt(34,-97),frontAnkle:pt(61,-71),backKnee:pt(-29,-80),backAnkle:pt(-53,-58),frontElbow:pt(32,-135),frontHand:pt(59,-116),backElbow:pt(-42,-126),backHand:pt(-57,-108)},1);
      const rotation=thrown?-.25-turn*1.65:-.8,ox=-10,oy=-90;
      for(const [key,value]of Object.entries(p))if(value&&typeof value==='object'){
        const x=value.x-ox,y=value.y+90;
        p[key]=pt(ox+x*Math.cos(rotation)-y*Math.sin(rotation),oy+x*Math.sin(rotation)+y*Math.cos(rotation));
      }p.headTilt+=rotation;
    }else{
      const fall=thrown?ease(clamp((t-thrown.time)/.24,0,1)):1;
      if(thrown)blendPose(p,{head:pt(-45,-133),neck:pt(-42,-114),chest:pt(-32,-88),hip:pt(-7,-49),frontShoulder:pt(-19,-101),frontElbow:pt(8,-82),frontHand:pt(27,-101),backShoulder:pt(-45,-103),backElbow:pt(-61,-76),backHand:pt(-75,-61),backKnee:pt(-25,-29),backAnkle:pt(-37,-10),frontKnee:pt(39,-38),frontAnkle:pt(63,-10),headTilt:-.5},1);
      blendPose(p,{head:pt(-89,-29),neck:pt(-68,-24),chest:pt(-46,-27),hip:pt(-3,-21),backShoulder:pt(-58,-35),backElbow:pt(-71,-16),backHand:pt(-42,-9),frontShoulder:pt(-39,-26),frontElbow:pt(-32,-12),frontHand:pt(-4,-9),backHip:pt(-8,-27),backKnee:pt(30,-32),backAnkle:pt(73,-13),frontHip:pt(3,-18),frontKnee:pt(48,-22),frontAnkle:pt(95,-10),headTilt:-1.24},fall);
    }
  }
  const tech=poseEvent(state,e=>e.type==='tech'&&(e.actor===f.id||e.target===f.id),.32);
  if(tech&&(f.knockdownRemaining||0)<=0){
    const recoil=1-clamp((state.time-tech.time)/.32,0,1);
    blendPose(p,{head:pt(-17,-177),chest:pt(-20,-132),frontElbow:pt(24,-128),frontHand:pt(50,-151),backElbow:pt(-11,-120),backHand:pt(28,-144),frontAnkle:pt(58,-10),backAnkle:pt(-66,-10)},recoil);
  }
  return p;
}

export class ArenaRenderer {
  constructor(canvas){
    this.canvas=canvas;this.ctx=canvas.getContext('2d');this.width=0;this.height=0;this.dpr=1;this.background=null;
    this.resize();
  }
  setBackground(url){
    if(!url||typeof Image==='undefined')return;
    const image=new Image();image.onload=()=>{this.background=image;};image.src=url;
  }
  resize(){
    const rect=this.canvas.getBoundingClientRect();const width=Math.max(1,rect.width||this.canvas.clientWidth||1000);const height=Math.max(1,rect.height||this.canvas.clientHeight||570);const dpr=Math.min(globalThis.devicePixelRatio||1,2);
    if(width===this.width&&height===this.height&&dpr===this.dpr)return;this.width=width;this.height=height;this.dpr=dpr;this.canvas.width=Math.round(width*dpr);this.canvas.height=Math.round(height*dpr);
  }
  render(state,{paused=false,intro=false,finishElapsed=0}={}){
    this.resize();const ctx=this.ctx;if(!ctx||!state)return;
    if(state.status==='finished'&&finishElapsed>0)state={...state,visualTime:now(state)+finishElapsed,poseTime:state.time+finishElapsed,fighters:state.fighters.map(f=>f.hp<=0?{...f,z:Math.max(0,(f.z||0)-finishElapsed*240)}:f)};
    const t=now(state);
    ctx.setTransform(this.dpr,0,0,this.dpr,0,0);ctx.clearRect(0,0,this.width,this.height);const backfill=ctx.createLinearGradient(0,0,0,this.height);backfill.addColorStop(0,'#071021');backfill.addColorStop(.7,'#162439');backfill.addColorStop(1,'#0d1928');ctx.fillStyle=backfill;ctx.fillRect(0,0,this.width,this.height);
    const scale=Math.min(this.width/1000,this.height/570);ctx.translate((this.width-1000*scale)/2,(this.height-570*scale)/2);ctx.scale(scale,scale);
    const events=state.events||[];const impact=[...events].reverse().find(e=>['hit','break'].includes(e.type)&&t-eventTime(e)<.28);
    const special=[...events].reverse().find(e=>e.type==='special'&&t-eventTime(e)<.78&&state.fighters[e.actor]?.action==='special');
    const shake=impact?(impact.action==='special'?10:impact.action==='heavy'||impact.action==='uppercut'||impact.action==='throw'?7:3)*(1-(t-eventTime(impact))/.28):0;
    const zoom=special?1+.045*Math.sin(clamp((t-eventTime(special))/.78,0,1)*Math.PI):impact?.action==='special'?1.025:1;
    ctx.save();ctx.translate(500+Math.sin(t*137)*shake,330+Math.cos(t*173)*shake*.65);ctx.scale(zoom,zoom);ctx.translate(-500,-330);
    this.drawBackground(ctx,state);this.drawFloor(ctx,state);
    if(special){ctx.fillStyle=`rgba(2,7,17,${.45*(1-clamp((t-eventTime(special))/.78,0,1))+.12})`;ctx.fillRect(0,0,1000,570);}
    this.drawGroundEffects(ctx,state);
    for(const f of state.fighters)this.drawAura(ctx,f,state);
    // The striking fighter is drawn last so close-range contact remains readable.
    const fighters=[...state.fighters].sort((a,b)=>(a.phase==='active'&&ATTACKS.has(a.action)?1:0)-(b.phase==='active'&&ATTACKS.has(b.action)?1:0));
    for(const f of fighters)this.drawFighter(ctx,f,state);
    this.drawAttackFX(ctx,state);this.drawImpactFX(ctx,state);this.drawTacticalFX(ctx,state);ctx.restore();
    this.drawOverlay(ctx,state,paused,intro,special,finishElapsed);
  }
  drawBackground(ctx,state){
    const t=now(state);
    if(this.background){
      const img=this.background;const scale=Math.max(1000/img.width,570/img.height);const w=img.width*scale,h=img.height*scale;ctx.drawImage(img,(1000-w)/2,(570-h)/2,w,h);
      const grad=ctx.createLinearGradient(0,0,0,570);grad.addColorStop(0,'rgba(5,12,25,.15)');grad.addColorStop(.65,'rgba(5,12,25,.08)');grad.addColorStop(1,'rgba(5,12,25,.45)');ctx.fillStyle=grad;ctx.fillRect(0,0,1000,570);
      return;
    }
    let gradient=ctx.createLinearGradient(0,0,0,570);gradient.addColorStop(0,'#071021');gradient.addColorStop(.42,'#202a43');gradient.addColorStop(.75,'#344358');gradient.addColorStop(1,'#111a2b');ctx.fillStyle=gradient;ctx.fillRect(0,0,1000,570);
    // Industrial skyline: parallax depth, signage and scattered occupied windows.
    const city=[[-35,170,93,260],[46,229,75,210],[107,149,109,270],[219,208,61,230],[278,180,79,240],[354,250,104,180],[456,174,90,249],[541,205,61,220],[600,132,107,300],[710,192,85,230],[794,221,63,200],[850,160,91,270],[939,204,85,240]];
    for(let i=0;i<city.length;i++){
      const[x,y,w,h]=city[i];ctx.fillStyle=i%2?'#152139':'#101b31';ctx.fillRect(x,y,w,h);ctx.fillStyle='#39485f';ctx.fillRect(x,y,w,3);
      for(let xx=x+9;xx<x+w-5;xx+=13)for(let yy=y+15;yy<y+h-4;yy+=20){if(hash(xx*4+yy+i)>.58){ctx.fillStyle=hash(xx+yy)>.65?'#5e8e9b':'#43576f';ctx.globalAlpha=.25+hash(xx*2+yy)*.4;ctx.fillRect(xx,yy,4,7);}}ctx.globalAlpha=1;
      line(ctx,pt(x+w*.6,y),pt(x+w*.6,y-25-i%3*13),'#4a586d',1.5);
    }
    // Hazy moon and crossing floodlights.
    gradient=ctx.createRadialGradient(728,95,10,728,95,116);gradient.addColorStop(0,'rgba(178,209,221,.21)');gradient.addColorStop(1,'rgba(178,209,221,0)');ctx.fillStyle=gradient;ctx.fillRect(600,0,260,230);ellipse(ctx,728,95,46,46,'#91a7bb');ctx.save();ctx.globalAlpha=.16;ellipse(ctx,715,81,12,15,'#354861');ellipse(ctx,745,109,17,10,'#354861');ellipse(ctx,730,66,8,6,'#354861');ctx.restore();
    ctx.save();ctx.globalAlpha=.08;polygon(ctx,[pt(118,360),pt(504,0),pt(628,0)],'#dce5d8');polygon(ctx,[pt(860,370),pt(330,0),pt(437,0)],'#a5c9e6');ctx.restore();
    // Left rooftop sign.
    ctx.save();ctx.translate(97,276);ctx.rotate(-.05);polygon(ctx,[pt(-66,-42),pt(68,-42),pt(68,31),pt(-66,31)],'#0a1626','#528497',2);
    ctx.shadowColor='#69d9ef';ctx.shadowBlur=11;ctx.fillStyle='#8fe2ed';ctx.font='italic 900 29px sans-serif';ctx.textAlign='center';ctx.fillText('CIRCUIT',0,-2);ctx.shadowBlur=0;ctx.fillStyle='#678394';ctx.font='8px monospace';ctx.fillText('AFTER HOURS / FIGHT CLUB',0,17);ctx.restore();
    // Right vertical amber sign, not an imitation of a real arcade brand.
    ctx.fillStyle='#24202b';ctx.fillRect(853,153,41,185);ctx.strokeStyle='#7a5145';ctx.lineWidth=2;ctx.strokeRect(853,153,41,185);ctx.save();ctx.shadowColor='#ff8354';ctx.shadowBlur=10;ctx.fillStyle='#e99c6b';ctx.font='900 22px sans-serif';ctx.textAlign='center';['夜','战','区'].forEach((word,i)=>ctx.fillText(word,874,195+i*42));ctx.restore();
    // Port cranes occupy the middle distance behind the rooftop railing.
    ctx.save();ctx.strokeStyle='#0c192c';ctx.lineWidth=7;ctx.lineJoin='miter';
    for(const [x,dir]of[[335,1],[745,-1]]){
      line(ctx,pt(x-29,382),pt(x,264),'#102238',10);line(ctx,pt(x+24,382),pt(x,264),'#102238',9);
      line(ctx,pt(x-53*dir,270),pt(x+125*dir,222),'#102238',9);
      line(ctx,pt(x-53*dir,270),pt(x+125*dir,245),'#182d42',5);
      for(let i=0;i<6;i++)line(ctx,pt(x-44*dir+i*27*dir,267-i*7),pt(x-28*dir+i*27*dir,266-i*4),'#263a4d',2);
      line(ctx,pt(x+103*dir,228),pt(x+103*dir,323),'#273d50',1.2);
      line(ctx,pt(x+103*dir,323),pt(x+112*dir,331),'#15273b',4);
      ellipse(ctx,x+125*dir,222,2,2,'#de7760');
    }ctx.restore();
    // Rail, utility equipment and overhead cables.
    ctx.fillStyle='#121c2c';ctx.fillRect(0,380,1000,15);ctx.fillStyle='#071321';ctx.fillRect(0,420,1000,18);
    for(let x=15;x<1000;x+=110){polygon(ctx,[pt(x,390),pt(x+9,390),pt(x+18,438),pt(x+9,438)],'#26354a');}
    line(ctx,pt(0,381),pt(1000,381),'#5a7383',2);
    line(ctx,pt(0,416),pt(1000,416),'#334e62',2);
    ctx.strokeStyle='#0a1422';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(0,71);ctx.quadraticCurveTo(550,191,1000,31);ctx.stroke();
    ctx.beginPath();ctx.moveTo(0,42);ctx.quadraticCurveTo(650,143,1000,12);ctx.stroke();
    for(const[x,y,w,h]of[[15,351,57,79],[930,366,81,62]]){ctx.fillStyle='#1a2c3d';ctx.fillRect(x,y,w,h);ctx.strokeStyle='#3c5262';ctx.strokeRect(x,y,w,h);for(let n=0;n<6;n++)line(ctx,pt(x+8,y+12+n*6),pt(x+w-8,y+12+n*6),'#0c1726',2);}
    // Ground fog is painted behind the fighters.
    gradient=ctx.createLinearGradient(0,360,0,453);gradient.addColorStop(0,'rgba(66,104,129,0)');gradient.addColorStop(.6,'rgba(97,133,154,.19)');gradient.addColorStop(1,'rgba(48,74,95,0)');ctx.fillStyle=gradient;ctx.fillRect(0,360,1000,110);
  }
  drawFloor(ctx,state){
    // Keep an explicit ground plane even when using a generated background.
    const gradient=ctx.createLinearGradient(0,437,0,570);gradient.addColorStop(0,this.background?'rgba(13,25,40,.28)':'#263648');gradient.addColorStop(1,this.background?'rgba(6,14,24,.82)':'#0d1928');ctx.fillStyle=gradient;ctx.fillRect(0,437,1000,133);
    for(let x=-600;x<1700;x+=165)line(ctx,pt(500+(x-500)*.2,438),pt(x,570),'rgba(144,178,193,.1)',1);
    [448,471,510,559].forEach(y=>line(ctx,pt(0,y),pt(1000,y),'rgba(154,183,195,.1)',1));
    for(const[x,color]of[[160,'rgba(62,185,219,.13)'],[834,'rgba(238,127,82,.12)']]){
      const g=ctx.createRadialGradient(x,495,4,x,495,170);g.addColorStop(0,color);g.addColorStop(1,'rgba(0,0,0,0)');ctx.fillStyle=g;ctx.fillRect(x-180,440,360,130);
    }
    ctx.save();ctx.globalAlpha=.2;polygon(ctx,[pt(385,542),pt(630,542),pt(652,554),pt(369,554)],'#91a3ae');ctx.restore();
    for(let x=395;x<628;x+=28)line(ctx,pt(x,543),pt(x-8,553),'#172735',10);
    // Faint visible arena limits coincide with the engine's horizontal bounds.
    for(const[x,color]of[[projectX(BOUNDS.left),'#5dc4e3'],[projectX(BOUNDS.right),'#e08a5e']]){ctx.save();ctx.globalAlpha=.32;line(ctx,pt(x-19,493),pt(x+19,493),color,2);ctx.restore();}
  }
  drawGroundEffects(ctx,state){
    const t=now(state);
    for(const f of state.fighters){
      const x=projectX(f.x),z=f.z||0;const width=clamp(54-z*.18,24,54);ellipse(ctx,x,FLOOR+4,width,8,'rgba(0,5,12,.46)');ellipse(ctx,x,FLOOR+4,width*.64,4,'rgba(0,5,12,.45)');
      if(f.meter>=100){ctx.save();ctx.globalAlpha=.5+.15*Math.sin(t*8);ellipse(ctx,x,FLOOR+2,65,8,null,PALETTES[f.id].accent,1.5);ctx.restore();}
    }
    for(const e of state.events||[]){
      const age=t-eventTime(e);if(age<0||age>.5||!['land','jump','dodge'].includes(e.type))continue;
      const f=state.fighters[e.actor??0];const x=projectX(Number.isFinite(e.x)?e.x:f.x);const power=e.type==='land'?(e.knockdown?2.1:1.3):1;
      ctx.save();ctx.globalAlpha=(1-age/.5)*.47;
      for(let n=0;n<8;n++){const side=n%2?-1:1;const speed=25+hash(n+e.id)*45;const xx=x+side*(12+age*speed*3);const yy=FLOOR-age*hash(n+8)*35;ellipse(ctx,xx,yy,(5+age*15)*power,3+age*6,'#a5bac4');}
      strokeArc(ctx,x,FLOOR,20+age*100,4+age*13,0,Math.PI*2,'#b7d1dc',1.5);ctx.restore();
    }
  }
  drawAura(ctx,f,state){
    const t=now(state),c=PALETTES[f.id],x=projectX(f.x),y=FLOOR-(f.z||0)*.85;const special=f.action==='special';if(f.meter<100&&!special)return;
    ctx.save();ctx.globalCompositeOperation='screen';const g=ctx.createRadialGradient(x,y-100,10,x,y-100,125);g.addColorStop(0,special?'rgba(70,170,220,.25)':'rgba(70,170,220,.08)');g.addColorStop(1,'rgba(70,170,220,0)');ctx.fillStyle=g;ctx.fillRect(x-150,y-250,300,260);
    for(let i=0;i<9;i++){
      const phase=(t*(special?1.8:1)+hash(i+f.id*19))%1;const xx=x+(hash(i*41)-.5)*95;const yy=y-phase*245;
      ctx.globalAlpha=(1-phase)*(special?.7:.35);polygon(ctx,[pt(xx-2,yy),pt(xx+1,yy-15-hash(i)*24),pt(xx+3,yy+5)],c.accent);
    }ctx.restore();
  }
  drawFighter(ctx,f,state){
    const c=PALETTES[f.id%2],x=projectX(f.x),y=FLOOR-(f.z||0)*.85,dir=Math.cos(f.facing||0)<0?-1:1;
    const pose=fighterPose(f,state);const t=now(state);
    if((f.action==='dodge'&&f.phase==='active')||(f.action==='dash'&&f.phase!=='recovery')||f.action==='special'){
      const sign=f.action==='dodge'?1:-1;
      for(let i=3;i>=1;i--){ctx.save();ctx.globalAlpha=(.18-i*.035);ctx.translate(x+sign*dir*i*22,y);ctx.scale(dir,1);this.drawBody(ctx,pose,c,f,t,true,false);ctx.restore();}
    }
    ctx.save();ctx.translate(x,y);ctx.scale(dir,1);this.drawBody(ctx,pose,c,f,t,false,Boolean(poseEvent(state,e=>e.type==='block'&&e.target===f.id,.24)&&GUARDS.has(f.action)));ctx.restore();
  }
  drawBody(ctx,p,c,f,t,ghost=false,blocked=false){
    ctx.lineJoin='round';ctx.lineCap='round';
    if(ghost){
      // A single-color silhouette makes afterimages distinct from the main fighter.
      ctx.shadowColor=c.glow;ctx.shadowBlur=9;
    }
    const color=(key)=>ghost?c.accent:c[key];
    // Long waist sash and short jacket tails move with the actual action.
    const sashShift=Math.sin(t*10+f.id)*7;const extending=ATTACKS.has(f.action)&&f.phase==='active';
    polygon(ctx,[pt(p.hip.x-15,p.hip.y-5),pt(p.hip.x-29,p.hip.y+10),pt(p.hip.x-63-(extending?20:0),p.hip.y+22+sashShift),pt(p.hip.x-42,p.hip.y+8),pt(p.hip.x-24,p.hip.y-7)],color('trim'),'#111a28',1.5);
    polygon(ctx,[pt(p.hip.x-17,p.hip.y+1),pt(p.hip.x-27,p.hip.y+28),pt(p.hip.x-61,p.hip.y+46-sashShift),pt(p.hip.x-42,p.hip.y+20),pt(p.hip.x-24,p.hip.y-5)],color('jacketDark'));
    const leg=(hip,knee,ankle,front)=>{
      beam(ctx,hip,knee,front?19:17,14,color('pants'),color('pantsDark'),color('pantsLight'));
      // Folded, substantial trouser legs rather than stick limbs.
      polygon(ctx,[pt(hip.x-12,hip.y+6),pt(knee.x-10,knee.y-7),pt(knee.x+5,knee.y-3),pt(hip.x+3,hip.y+3)],color('pantsLight'));
      ellipse(ctx,knee.x,knee.y,14,11,color('pants'),'#111724',1.5);
      beam(ctx,knee,ankle,14,10,color('pants'),color('pantsDark'),color('pantsLight'));
      line(ctx,pt(knee.x-7,knee.y+5),pt(ankle.x-5,ankle.y-9),color('pantsLight'),2);
      // Angular metal knee cap with a luminous trim.
      polygon(ctx,[pt(knee.x-8,knee.y-8),pt(knee.x+7,knee.y-9),pt(knee.x+13,knee.y),pt(knee.x+3,knee.y+10),pt(knee.x-10,knee.y+4)],front?color('jacketDark'):color('pantsDark'),'#0d1522',1);
      line(ctx,pt(knee.x-4,knee.y-5),pt(knee.x+6,knee.y-6),color('trim'),2);
      this.drawBoot(ctx,knee,ankle,c,ghost);
    };
    leg(p.backHip,p.backKnee,p.backAnkle,false);
    leg(p.frontHip,p.frontKnee,p.frontAnkle,true);
    // Rear arm.
    this.drawArm(ctx,p.backShoulder,p.backElbow,p.backHand,c,false,ghost,f.action==='throw'&&!f.hasHit);
    // Waist, abdominal body and fitted sleeveless jacket.
    const h=p.hip,ch=p.chest;
    polygon(ctx,[pt(ch.x-23,ch.y-19),pt(ch.x+19,ch.y-17),pt(h.x+19,h.y-8),pt(h.x+14,h.y+8),pt(h.x-21,h.y+7),pt(ch.x-30,ch.y+1)],color('shirt'),'#0b1421',2);
    polygon(ctx,[pt(ch.x-23,ch.y-19),pt(ch.x-4,ch.y-26),pt(ch.x+2,ch.y-8),pt(h.x-2,h.y-12),pt(h.x-11,h.y+3),pt(h.x-26,h.y+8),pt(ch.x-29,ch.y+6)],color('jacket'),color('jacketDark'),1.8);
    polygon(ctx,[pt(ch.x-21,ch.y-19),pt(ch.x-12,ch.y-23),pt(ch.x-13,ch.y+4),pt(h.x-16,h.y-5),pt(h.x-21,h.y+2)],color('jacketLight'));
    polygon(ctx,[pt(ch.x+4,ch.y-24),pt(ch.x+23,ch.y-16),pt(ch.x+25,ch.y+8),pt(h.x+18,h.y+2),pt(h.x+6,h.y-7),pt(ch.x+7,ch.y-5)],color('jacket'),color('jacketDark'),1.5);
    polygon(ctx,[pt(ch.x+8,ch.y-17),pt(ch.x+18,ch.y-13),pt(ch.x+17,ch.y+6),pt(h.x+9,h.y-6)],color('jacketLight'));
    line(ctx,pt(ch.x-8,ch.y-15),pt(h.x-4,h.y-8),color('trim'),3);
    line(ctx,pt(ch.x+1,ch.y+5),pt(ch.x+11,ch.y+8),color('pantsLight'),2);
    line(ctx,pt(ch.x-1,ch.y+15),pt(ch.x+9,ch.y+16),color('pantsLight'),2);
    polygon(ctx,[pt(h.x-23,h.y-7),pt(h.x+19,h.y-8),pt(h.x+20,h.y+3),pt(h.x-23,h.y+6)],color('pantsDark'),'#0b1421',1);
    polygon(ctx,[pt(h.x-2,h.y-7),pt(h.x+9,h.y-7),pt(h.x+8,h.y+3),pt(h.x-2,h.y+4)],color('trim'));
    // Head is visibly human beneath a cybernetic mask.
    this.drawHead(ctx,p,c,f,ghost);
    // Foreground shoulder, exposed upper arm and oversized technical gauntlet.
    this.drawArm(ctx,p.frontShoulder,p.frontElbow,p.frontHand,c,true,ghost,f.action==='throw'&&!f.hasHit);
    if(GUARDS.has(f.action)&&f.phase==='active'&&!ghost){
      const low=f.action==='crouchGuard';
      ctx.save();ctx.globalAlpha=blocked?.9:.34;ctx.strokeStyle=c.accent;ctx.lineWidth=blocked?3:1.7;ctx.shadowColor=c.glow;ctx.shadowBlur=blocked?12:5;
      if(low){
        ctx.beginPath();ctx.moveTo(44,-116);ctx.quadraticCurveTo(62,-77,48,-26);ctx.stroke();
        line(ctx,pt(40,-29),pt(55,-29),c.accent,2);
      }else{
        ctx.beginPath();ctx.moveTo(42,-203);ctx.quadraticCurveTo(66,-154,46,-101);ctx.stroke();
        line(ctx,pt(36,-201),pt(49,-201),c.accent,2);
      }
      ctx.restore();
    }
    // White contour glint is brief and tied to an actual injury state.
    if((f.hurtRemaining||0)>.12&&!ghost&&!blocked){ctx.save();ctx.globalAlpha=.2;ctx.globalCompositeOperation='screen';ellipse(ctx,p.chest.x,p.chest.y,32,49,'#fff2e1');ctx.restore();}
  }
  drawBoot(ctx,knee,ankle,c,ghost){
    const fill=ghost?c.accent:c.boot,trim=ghost?c.accent:c.trim;
    const dx=ankle.x-knee.x,dy=ankle.y-knee.y;const angle=Math.atan2(dy,dx)-Math.PI/2;
    ctx.save();ctx.translate(ankle.x,ankle.y);ctx.rotate(angle*.75);
    polygon(ctx,[pt(-11,-24),pt(10,-24),pt(13,-6),pt(28,0),pt(32,9),pt(26,12),pt(-12,10),pt(-14,4)],fill,'#09111c',2);
    polygon(ctx,[pt(-7,-23),pt(5,-23),pt(7,-6),pt(-6,-4)],ghost?c.accent:c.pantsLight);
    line(ctx,pt(-10,6),pt(28,7),ghost?c.accent:'#62717c',3);
    line(ctx,pt(-9,-16),pt(8,-16),trim,3);line(ctx,pt(-8,-9),pt(10,-9),trim,2);
    ctx.restore();
  }
  drawArm(ctx,shoulder,elbow,hand,c,front,ghost,open=false){
    const skin=ghost?c.accent:c.skin,shade=ghost?c.accent:c.skinDark,light=ghost?c.accent:c.skinLight;
    beam(ctx,shoulder,elbow,front?13:11,9,skin,shade,light);ellipse(ctx,elbow.x,elbow.y,9,9,shade,'#18202b',1.4);
    // Rounded shoulder pauldron gives a substantial, recognizable silhouette.
    polygon(ctx,[pt(shoulder.x-15,shoulder.y-10),pt(shoulder.x-2,shoulder.y-17),pt(shoulder.x+13,shoulder.y-12),pt(shoulder.x+17,shoulder.y+5),pt(shoulder.x+6,shoulder.y+14),pt(shoulder.x-13,shoulder.y+7)],ghost?c.accent:c.jacket,'#15212d',2);
    polygon(ctx,[pt(shoulder.x-12,shoulder.y-8),pt(shoulder.x-1,shoulder.y-13),pt(shoulder.x+10,shoulder.y-9),pt(shoulder.x+8,shoulder.y-4),pt(shoulder.x-9,shoulder.y)],ghost?c.accent:c.jacketLight);
    line(ctx,pt(shoulder.x-9,shoulder.y+4),pt(shoulder.x+6,shoulder.y+7),ghost?c.accent:c.trim,3);
    beam(ctx,elbow,hand,10,12,ghost?c.accent:c.jacketDark,ghost?c.accent:c.pantsDark,ghost?c.accent:c.jacket);
    const dx=hand.x-elbow.x,dy=hand.y-elbow.y,angle=Math.atan2(dy,dx);
    ctx.save();ctx.translate(hand.x,hand.y);ctx.rotate(angle);
    polygon(ctx,[pt(-20,-12),pt(-4,-15),pt(13,-12),pt(17,-5),pt(16,9),pt(8,14),pt(-17,11)],ghost?c.accent:c.trim,'#10202d',2);
    polygon(ctx,[pt(-15,-11),pt(-2,-12),pt(8,-8),pt(6,-3),pt(-16,-4)],ghost?c.accent:c.accent);
    polygon(ctx,[pt(-16,3),pt(8,4),pt(12,9),pt(6,12),pt(-16,10)],ghost?c.accent:c.jacketDark);
    for(let i=0;i<3;i++)line(ctx,pt(2+i*4,-10),pt(2+i*4,-3),ghost?c.accent:c.light,1.4);
    line(ctx,pt(-17,-10),pt(-17,9),ghost?c.accent:c.light,2);
    if(open){
      // A reaching claw silhouette identifies the grab before contact.
      line(ctx,pt(10,-10),pt(24,-15),ghost?c.accent:c.jacket,5);
      line(ctx,pt(24,-15),pt(29,-8),ghost?c.accent:c.accent,4);
      line(ctx,pt(10,9),pt(24,15),ghost?c.accent:c.jacket,5);
      line(ctx,pt(24,15),pt(29,8),ghost?c.accent:c.accent,4);
    }
    ctx.restore();
  }
  drawHead(ctx,p,c,f,ghost){
    const h=p.head;ctx.save();ctx.translate(h.x,h.y);ctx.rotate(p.headTilt||0);
    polygon(ctx,[pt(-15,14),pt(-9,27),pt(8,27),pt(13,12)],ghost?c.accent:c.skinDark,'#14202b',1.4);
    polygon(ctx,[pt(-19,-16),pt(-5,-25),pt(12,-21),pt(22,-7),pt(20,5),pt(28,9),pt(18,14),pt(14,24),pt(-2,25),pt(-16,13),pt(-21,-3)],ghost?c.accent:c.skin,'#121d2a',2);
    polygon(ctx,[pt(-13,-14),pt(0,-22),pt(11,-17),pt(18,-5),pt(11,10),pt(5,20),pt(-6,16)],ghost?c.accent:c.skinLight);
    // Original asymmetric hair silhouette.
    polygon(ctx,f.id===0?[pt(-24,4),pt(-30,-13),pt(-23,-22),pt(-27,-32),pt(-12,-28),pt(-6,-40),pt(2,-30),pt(17,-35),pt(13,-23),pt(27,-22),pt(19,-11),pt(8,-15),pt(0,-8),pt(-7,-15),pt(-15,-7),pt(-15,8)]:[pt(-24,5),pt(-29,-16),pt(-16,-25),pt(-21,-37),pt(-7,-31),pt(2,-42),pt(6,-30),pt(22,-32),pt(18,-22),pt(29,-19),pt(20,-10),pt(9,-13),pt(2,-6),pt(-8,-11),pt(-14,4)],ghost?c.accent:c.hair,'#101a25',1.8);
    polygon(ctx,[pt(-22,-17),pt(-14,-24),pt(-16,-12),pt(-9,-19),pt(-9,-8),pt(-18,3)],ghost?c.accent:c.hairDark);
    if(f.id===1)polygon(ctx,[pt(3,-38),pt(7,-28),pt(19,-30),pt(14,-22),pt(6,-17),pt(-1,-12)],ghost?c.accent:c.trim);
    // Ear comms, brow and lit eye: a face instead of a featureless robot block.
    ellipse(ctx,-14,8,7,8,ghost?c.accent:c.jacketDark,'#142130',1);
    line(ctx,pt(-16,6),pt(-12,6),ghost?c.accent:c.accent,2);
    line(ctx,pt(8,-2),pt(20,0),'#1c2731',3);
    line(ctx,pt(11,2),pt(19,3),ghost?c.accent:c.light,2.4);
    polygon(ctx,[pt(-5,12),pt(12,11),pt(22,9),pt(19,21),pt(6,26),pt(-6,21)],ghost?c.accent:c.jacketDark,'#0e1926',1);
    line(ctx,pt(1,16),pt(15,15),ghost?c.accent:c.trim,2);
    line(ctx,pt(2,21),pt(11,20),ghost?c.accent:c.jacket,1);
    ctx.restore();
  }
  drawAttackFX(ctx,state){
    const t=now(state);
    for(const f of state.fighters){
      if(!ATTACKS.has(f.action))continue;const c=PALETTES[f.id],dir=Math.cos(f.facing||0)<0?-1:1,x=projectX(f.x),y=FLOOR-(f.z||0)*.85,phase=f.phase;
      ctx.save();ctx.translate(x,y);ctx.scale(dir,1);ctx.globalCompositeOperation='screen';
      if(f.action==='special'&&phase==='windup'){
        const p=clamp(f.phaseProgress??0,0,1);const g=ctx.createRadialGradient(-37,-139,1,-37,-139,25+p*35);g.addColorStop(0,'#fff6d8');g.addColorStop(.25,c.accent);g.addColorStop(1,'rgba(40,150,240,0)');ctx.fillStyle=g;ctx.fillRect(-115,-220,160,160);
        for(let i=0;i<10;i++){const angle=t*5+i*Math.PI/5;line(ctx,pt(-37+Math.cos(angle)*(75-p*35),-139+Math.sin(angle)*(75-p*35)),pt(-37+Math.cos(angle)*16,-139+Math.sin(angle)*16),c.accent,1.6);}
      }
      if(phase==='active'){
        const progress=f.phaseProgress??.5;
        if(['jab','dash'].includes(f.action)){
          const end=113;
          polygon(ctx,[pt(10,-164),pt(end+19,-149),pt(31,-132),pt(49,-147)],c.accent);
          polygon(ctx,[pt(36,-155),pt(end+24,-148),pt(39,-144)],'#f1ffff');
          for(let i=0;i<3;i++)line(ctx,pt(-25-i*7,-164+i*16),pt(39,-157+i*13),c.accent,1.5);
        }
        if(f.action==='heavy'){
          strokeArc(ctx,2,-151,116,106,-1.7,.45,c.glow,19,.35);
          strokeArc(ctx,2,-151,116,106,-1.52,.38,c.accent,7,.8);
          strokeArc(ctx,2,-151,116,106,-1.3,.32,c.light,2.4,.95);
        }
        if(f.action==='throw'&&!f.hasHit){
          // Reach streaks are not hit sparks; a whiff cannot imply a successful throw.
          ctx.globalAlpha=.5;
          line(ctx,pt(23,-172),pt(67,-161),c.accent,1.5);
          line(ctx,pt(30,-116),pt(78,-128),c.accent,1.5);
        }
        if(['kick','airkick'].includes(f.action)){
          strokeArc(ctx,29,-91,128,90,-1.8,.22,c.glow,19,.4);strokeArc(ctx,29,-91,128,90,-1.62,.12,c.accent,8,.9);strokeArc(ctx,29,-91,128,90,-1.45,.02,'#ebffff',2.4,.95);
        }
        if(f.action==='sweep'){
          strokeArc(ctx,12,-16,130,38,-1.23,.7,c.glow,16,.4);strokeArc(ctx,12,-16,130,38,-1.1,.6,c.accent,6,.9);strokeArc(ctx,12,-16,130,38,-.9,.5,'#fff1c9',2);
        }
        if(f.action==='uppercut'){
          strokeArc(ctx,11,-119,85,141,-1.6,.6,c.glow,24,.4);strokeArc(ctx,11,-119,85,141,-1.55,.45,c.accent,9,.9);strokeArc(ctx,11,-119,85,141,-1.5,.3,'#ecffff',2.5);
        }
        if(f.action==='special'){
          const pulse=.68+.32*Math.sin((f.actionElapsed||0)*39);const end=ACTIONS.special?.range||250;
          const g=ctx.createLinearGradient(70,0,end+28,0);g.addColorStop(0,c.light);g.addColorStop(.15,c.accent);g.addColorStop(.8,c.glow);g.addColorStop(1,'rgba(40,150,240,0)');
          ctx.globalAlpha=pulse*.8;polygon(ctx,[pt(74,-184),pt(end+25,-171),pt(end+52,-145),pt(end+22,-99),pt(74,-112),pt(113,-147)],g);
          ctx.globalAlpha=pulse;polygon(ctx,[pt(91,-162),pt(end+37,-146),pt(98,-131),pt(126,-147)],'#f4ffff');
          for(let i=0;i<6;i++){const yy=-184+i*17+Math.sin(t*27+i)*7;line(ctx,pt(56-i*11,yy),pt(end+hash(i)*36,yy+Math.sin(i)*10),c.accent,1.5);}
          strokeArc(ctx,117,-147,25+progress*20,61,-1.3,1.3,c.light,4,.85);
        }
      }
      ctx.restore();
    }
  }
  drawImpactFX(ctx,state){
    const t=now(state);
    for(const e of state.events||[]){
      const age=t-eventTime(e);if(age<0||age>.78||!['hit','block','break'].includes(e.type))continue;
      const target=state.fighters[e.target??1];
      const x=projectX(Number.isFinite(e.x)?e.x:target.x),z=Number.isFinite(e.z)?e.z:(target.z||0);
      const lowGuard=e.defense==='crouchGuard';
      const height=e.action==='sweep'?38:e.action==='throw'?91:lowGuard?96:e.action==='uppercut'||e.action==='heavy'?161:135;
      const y=FLOOR-z*.85-height;
      const block=e.type==='block',throwHit=e.action==='throw',power=e.action==='special'?1.7:e.action==='heavy'||e.action==='uppercut'?1.3:1;
      const c=block?(lowGuard?'#9aeac7':'#8dcfff'):'#ffe6ac';
      if(age<.3){
        const life=age/.3,burst=ease(life);
        ctx.save();ctx.globalCompositeOperation='screen';ctx.globalAlpha=(1-life)*.95;
        if(block){
          // A closed shield ring plus a small deflection flash, not a clean-hit burst.
          const direction=Math.cos(target.facing||0)<0?-1:1;
          strokeArc(ctx,x,y,17+burst*26,23+burst*36,-Math.PI,Math.PI,c,3*(1-life)+1);
          glowLine(ctx,pt(x-10*direction,y-15),pt(x+13*direction,y+15),'#eaffff',3,9);
          for(let n=0;n<6;n++){
            const angle=(hash(n+e.id)-.5)*Math.PI;
            const travel=(12+hash(n+6)*40)*burst;
            line(ctx,pt(x+direction*travel,y+Math.sin(angle)*travel),pt(x+direction*(travel+8),y+Math.sin(angle)*(travel+8)),c,1.5);
          }
        }else if(throwHit){
          // Two contact brackets show a successful grab; only this hit triggers the slam.
          strokeArc(ctx,x,y,25+burst*14,22,-1.2,1.2,'#ffd397',4);
          strokeArc(ctx,x,y,25+burst*14,22,Math.PI-1.2,Math.PI+1.2,'#ffd397',4);
          glowLine(ctx,pt(x-12,y+5),pt(x+12,y-5),'#fff3ce',3,8);
        }else{
          const points=[];for(let i=0;i<20;i++){const angle=i/20*Math.PI*2;const r=(i%2?7:29+hash(i+e.id)*28)*power*(.65+burst*.8);points.push(pt(x+Math.cos(angle)*r,y+Math.sin(angle)*r*.85));}
          polygon(ctx,points,'#ffb14f');
          const core=[];for(let i=0;i<16;i++){const angle=i/16*Math.PI*2;const r=(i%2?3:18+hash(i*3+e.id)*23)*power*(.6+burst*.65);core.push(pt(x+Math.cos(angle)*r,y+Math.sin(angle)*r*.82));}polygon(ctx,core,'#ffffe4');
          for(let n=0;n<15;n++){
            const angle=hash(n+e.id*11)*Math.PI*2;const travel=(25+hash(n+8)*80)*burst*power;const len=(7+hash(n+31)*22)*(1-life);
            glowLine(ctx,pt(x+Math.cos(angle)*travel,y+Math.sin(angle)*travel*.73),pt(x+Math.cos(angle)*(travel+len),y+Math.sin(angle)*(travel+len)*.73),n%3===0?'#ffffff':c,n%4===0?4:2,8);
          }
          ellipse(ctx,x,y,(16+burst*61)*power,(16+burst*43)*power,null,c,1.5);
          if(e.action==='special')ellipse(ctx,x,y,(20+burst*124),(20+burst*89),null,'#e1ffff',3*(1-life)+.5);
        }
        ctx.restore();
      }
      if(throwHit){
        const fallAge=state.time-e.time-.12;
        if(fallAge>=0&&fallAge<.38){
          const progress=fallAge/.38,groundX=projectX(target.x);
          ctx.save();ctx.globalAlpha=(1-progress)*.7;
          strokeArc(ctx,groundX,FLOOR,27+progress*85,5+progress*17,0,Math.PI*2,'#e8c298',2.4);
          for(let n=0;n<11;n++){
            const side=n%2?-1:1,travel=(15+hash(n+e.id)*65)*ease(progress);
            const px=groundX+side*travel,py=FLOOR-5-Math.sin(progress*Math.PI)*(5+hash(n+12)*30);
            polygon(ctx,[pt(px-3,py),pt(px,py-5),pt(px+5,py+1)],n%3?'#8faaa9':'#e6c6a5');
          }
          ctx.restore();
        }
      }
      if(e.damage>0&&!block){
        ctx.save();ctx.globalAlpha=clamp((.78-age)*2.5,0,1);ctx.translate(x+18,y-38-age*46);ctx.rotate(-.08);ctx.font=`italic 900 ${e.action==='special'?28:22}px Impact,Arial Black,sans-serif`;ctx.textAlign='center';ctx.strokeStyle='#152033';ctx.lineWidth=4;const text=`−${Math.round(e.damage)}`;ctx.strokeText(text,0,0);ctx.fillStyle='#fff5d8';ctx.fillText(text,0,0);ctx.restore();
      }
      if(e.type==='break'){
        ctx.save();ctx.globalAlpha=clamp((.78-age)*2,0,1);ctx.font='italic 900 20px Impact,sans-serif';ctx.fillStyle='#ffd494';ctx.textAlign='center';ctx.fillText('GUARD BREAK',x,y-72-age*15);ctx.restore();
      }
    }
  }
  drawTacticalFX(ctx,state){
    const t=now(state);
    const tech=recentEvent(state,e=>e.type==='tech',.6);
    if(tech){
      const age=t-eventTime(tech),progress=age/.6,x=(projectX(state.fighters[0].x)+projectX(state.fighters[1].x))/2;
      ctx.save();ctx.globalAlpha=(1-progress)*.9;ctx.globalCompositeOperation='screen';
      for(const side of [-1,1]){
        const spread=14+ease(progress)*54;
        polygon(ctx,[pt(x+side*spread,FLOOR-155),pt(x+side*(spread+18),FLOOR-134),pt(x+side*spread,FLOOR-114),pt(x+side*(spread+7),FLOOR-134)],'#e8edf7');
      }
      ctx.restore();
    }
    for(const f of state.fighters){
      const event=recentEvent(state,e=>
        (e.type==='tech'&&(e.actor===f.id||e.target===f.id))||
        (e.type==='block'&&e.target===f.id)||
        (e.type==='avoid'&&e.actor===f.id)||
        (e.type==='hit'&&e.actor===f.id&&(e.counterHit||e.punish||e.action==='throw'))||
        (e.type==='miss'&&e.actor===f.id),.58);
      if(!event)continue;
      const age=t-eventTime(event);let label,color=PALETTES[f.id].light;
      if(event.type==='tech')label='拆投';
      else if(event.type==='block'){label=event.defense==='crouchGuard'?'蹲防成功':'站防成功';color=event.defense==='crouchGuard'?'#9aeac7':'#a6d9ff';}
      else if(event.type==='avoid'){label=event.defense==='dodge'?'后闪避开':event.defense==='duck'?'下蹲避开':event.defense==='jump'?'跃过低扫':'避开攻击';color='#b4efdb';}
      else if(event.type==='miss'){label=event.action==='throw'?'投技落空':'挥空';color='#a0afc4';}
      else if(event.action==='throw'){label='投技命中';color='#ffd094';}
      else if(event.punish){label='收招惩罚';color='#ffe0a2';}
      else if(event.counterHit){label='打断起手';color='#ffd7a3';}
      if(!label)continue;
      const x=clamp(projectX(f.x),100,900),y=Math.max(138,FLOOR-(f.z||0)*.85-251-age*13);
      ctx.save();ctx.globalAlpha=clamp((.58-age)*5,0,1);ctx.textAlign='center';ctx.font='700 12px system-ui,sans-serif';
      const width=label.length*13+16;
      rounded(ctx,x-width/2,y-14,width,23,3);ctx.fillStyle='rgba(8,18,31,.85)';ctx.fill();
      line(ctx,pt(x-width/2,y+9),pt(x+width/2,y+9),color,1.5);
      ctx.fillStyle=color;ctx.fillText(label,x,y+2);ctx.restore();
    }
  }
  drawOverlay(ctx,state,paused,intro,special,finishElapsed=0){
    const t=now(state);
    // Screen-level feedback lasts through physics hitstop, using visualTime.
    const impact=[...(state.events||[])].reverse().find(e=>['hit','break'].includes(e.type)&&t-eventTime(e)<.065);
    if(impact?.action==='special'){ctx.fillStyle=`rgba(216,244,255,${.13*(1-(t-eventTime(impact))/.065)})`;ctx.fillRect(0,0,1000,570);}
    if(special){
      const age=t-eventTime(special),life=clamp(age/.78,0,1),actor=state.fighters[special.actor??0],c=PALETTES[actor.id];
      if(age<.55){
        const alpha=clamp((.55-age)*5,0,1);ctx.save();ctx.globalAlpha=alpha;
        polygon(ctx,[pt(0,85),pt(1000,55),pt(1000,154),pt(0,185)],'rgba(2,11,23,.83)');
        glowLine(ctx,pt(0,85),pt(1000,55),c.accent,2,9);glowLine(ctx,pt(0,185),pt(1000,154),c.accent,2,9);
        ctx.save();ctx.translate(500+(1-ease(clamp(age/.14,0,1)))*150,127);ctx.transform(1,0,-.17,1,0,0);ctx.textAlign='center';ctx.font='italic 900 58px Impact,Arial Black,sans-serif';ctx.strokeStyle=c.glow;ctx.lineWidth=2;ctx.strokeText('OVERDRIVE',0,0);ctx.fillStyle='#f0f8e6';ctx.fillText('OVERDRIVE',0,0);ctx.font='800 11px sans-serif';ctx.fillStyle=c.accent;ctx.fillText(`${actor.id===0?'A / BLUE':'B / ORANGE'}   ·   超  限  爆  发`,0,25);ctx.restore();ctx.restore();
      }
    }
    // The combo is a genuine engine count, not decorative telemetry.
    for(const f of state.fighters){
      const recent=[...(state.events||[])].reverse().find(e=>e.actor===f.id&&e.combo>=2&&['hit','break'].includes(e.type)&&t-eventTime(e)<1.15);
      if(!recent)continue;const age=t-eventTime(recent);const alpha=clamp((1.15-age)*3,0,1);const scale=1+Math.max(0,.15-age)*1.2;
      ctx.save();ctx.globalAlpha=alpha;ctx.translate(f.id?838:162,230);ctx.scale(scale,scale);ctx.transform(1,0,-.1,1,0,0);ctx.textAlign='center';ctx.font='italic 900 55px Impact,Arial Black,sans-serif';ctx.strokeStyle='#121c2c';ctx.lineWidth=5;ctx.strokeText(String(recent.combo),0,0);ctx.fillStyle=PALETTES[f.id].light;ctx.fillText(String(recent.combo),0,0);ctx.font='italic 800 17px Impact,sans-serif';ctx.fillStyle=PALETTES[f.id].accent;ctx.fillText('HIT COMBO',0,25);ctx.restore();
    }
    if(state.status==='finished'&&finishElapsed<1.4){
      const knockedOut=state.fighters.some(f=>f.hp<=0);const label=knockedOut?'K.O.':state.winner==='draw'?'DRAW':'TIME UP';const entrance=ease(clamp(finishElapsed/.18,0,1));
      ctx.save();ctx.translate(500,282);ctx.scale(1.3-.3*entrance,1.3-.3*entrance);ctx.transform(1,0,-.12,1,0,0);ctx.globalAlpha=clamp(finishElapsed*12,0,1);ctx.textAlign='center';ctx.textBaseline='middle';ctx.font=`italic 900 ${knockedOut?104:74}px Impact,Arial Black,sans-serif`;ctx.strokeStyle='#321e28';ctx.lineWidth=12;ctx.strokeText(label,5,7);ctx.strokeStyle='#e47943';ctx.lineWidth=6;ctx.strokeText(label,0,0);ctx.fillStyle='#fff0c1';ctx.fillText(label,0,0);ctx.restore();
    }
    // Subtle scanline finish gives the original artwork an arcade character.
    ctx.save();ctx.globalAlpha=.035;ctx.fillStyle='#000';for(let y=0;y<570;y+=4)ctx.fillRect(0,y,1000,1);ctx.restore();
  }
  destroy(){this.background=null;}
}
