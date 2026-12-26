// SAPPER — gfx.js
// `gfx` is whichever renderer is drawing: the Three.js 3D cutaway (gfx3d.js) when it started, otherwise the flat WebGL
// renderer in this file (textured materials, flood-fill lighting, an animated sky, bloom, blast shockwaves; also ?gl2d).
// render.js calls gfx.render() when gfx.ok; without WebGL2 the old canvas renderer in render.js is used instead.
// Loaded as a plain <script> in the order listed in index.html; all files share one global scope.
'use strict';

const gfx = gfx3d.ok ? gfx3d : (function () {
  const glcv = document.getElementById('gl');
  const G = { ok: false, canvas: glcv, lost: false };
  if (!glcv) return G;
  let gl = null;
  try {
    gl = glcv.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  } catch (e) {}
  if (!gl || /[?&]nogl\b/.test(location.search)) {
    glcv.hidden = true;
    return G;
  }

  // ---------- shaders
  const VS = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p,0.,1.); }`;

  const NOISE = `
float h21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1.,0.)),f.x), mix(h21(i+vec2(0.,1.)),h21(i+vec2(1.,1.)),f.x), f.y); }
float fbm(vec2 p){ float a=.5,t=0.; for(int k=0;k<4;k++){ t+=a*vn(p); p=p*2.03+17.; a*=.5; } return t/.9375; }
`;

  const FS_SCENE = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D uData, uLight, uEnt, uSil;
uniform vec2 uRes, uCam;
uniform float uScale, uTime, uRain, uSeed, uSkyFlash, uDetail;
uniform vec3 uPal[24];
uniform float uVar[24];
uniform vec4 uFlare[4];
uniform vec4 uBlast[6];
out vec4 o;
const float W=192., H=440., SKY=44.;
${NOISE}
int matAt(vec2 c){
  if (c.y < 0.) return 0;
  if (c.y >= H) return 14;
  c.x = clamp(c.x, 0., W-1.);
  return int(texelFetch(uData, ivec2(c), 0).r*255.+.5);
}
int flagsAt(vec2 c){
  if (c.y < 0. || c.y >= H) return 0;
  c.x = clamp(c.x, 0., W-1.);
  return int(texelFetch(uData, ivec2(c), 0).b*255.+.5);
}
bool sol(int t){ return !(t==0||t==4||t==10||t==16||t==23); }
bool soft(int t){ return t==1||t==2||t==3||t==8||t==9||t==15; }

// the earth changes as you go down: topsoil, red clay, blue marl, the black layer of the last war, then the Glow
vec3 strata(vec3 c, vec2 q){
  float d = q.y - SKY + (vn(q*vec2(.05,.11)+uSeed)-.5)*16.;
  vec3 t = mix(vec3(1.), vec3(1.2,.84,.72), smoothstep(45.,60.,d));
  t = mix(t, vec3(.84,.92,1.06), smoothstep(120.,140.,d));
  t = mix(t, vec3(.70,.66,.70), smoothstep(210.,235.,d));
  t = mix(t, vec3(.58,.84,.6), smoothstep(300.,330.,d));
  float line = step(.9, fract(d*.11 + vn(q*.07)*.6));
  return c*t*(1.-line*.14);
}
vec3 timber(vec3 base, vec2 tx, bool vert){
  vec2 p = vert ? tx.yx : tx;
  float board = floor(p.y/2.);
  float grain = h21(vec2(floor(p.x/3.+board*1.7), board+.5));
  vec3 c = base*(.8+.34*grain);
  if (mod(p.y,2.)<1.) c *= .84;
  if (h21(vec2(floor(p.x/5.),board)+2.)>.88 && mod(p.x,5.)<1.) c *= .66;
  return c;
}
vec3 wallCol(int w, vec2 tx){
  float n = h21(tx+3.1);
  vec3 c;
  if (w==2){ c = vec3(.135,.135,.155); c *= .78+.5*floor(vn(tx*.3+11.)*4.)/4.; if (abs(vn(tx*.45+5.)-.5)<.035) c *= .55; }
  else if (w==3){ c = vec3(.25,.2,.13)*(.88+.24*n); if (sin(tx.y*1.5+vn(tx*.2)*5.)>.86) c *= .86; }
  else { c = strata(vec3(.15,.105,.075), tx/4.)*(.8+.34*n); if (h21(floor(tx/2.)+9.)>.94) c *= 1.4; }
  return c;
}
vec3 sky(vec2 wp, out float em){
  vec2 q = floor(wp*4.)/4.;
  float hz = SKY-7.;
  float t = clamp((q.y+20.)/(hz+20.),0.,1.);
  vec3 c = mix(vec3(.03,.035,.07), vec3(.15,.085,.10), smoothstep(0.,.75,t));
  c = mix(c, vec3(.66,.28,.10), pow(t,5.)*.95);
  // stars through the smoke
  float st = h21(floor(wp*2.)+uSeed);
  if (st>.992 && t<.7) c += vec3(.5,.5,.6)*(.5+.5*sin(uTime*2.+st*90.))*(1.-t);
  // smoke and cloud, lit from below by the burning horizon
  float cl = fbm(vec2(q.x*.03+uTime*.012, q.y*.1));
  float cm = smoothstep(.42,.72,cl);
  vec3 ccol = mix(vec3(.045,.04,.055), vec3(.52,.2,.08), pow(t,2.6));
  c = mix(c, ccol, cm*.8);
  em = 0.;
  // the guns, far off: flashes along the horizon that light the cloud base
  for (int k=0;k<3;k++){
    float fk = float(k), ph = uTime*(.9+fk*.37)+fk*7.3, id = floor(ph), life = fract(ph);
    float on = step(.55, h21(vec2(id,fk+9.)));
    float fx = h21(vec2(id,fk))*W;
    float gl = on*exp(-life*7.)*exp(-abs(q.x-fx)*.045)*exp(-max(0.,hz-q.y)*.1);
    c += vec3(1.,.72,.42)*gl*(.5+cm*.6); em += gl*.5;
  }
  // storm: dim everything, lightning
  if (uRain>0.){
    c = mix(c, c*vec3(.45,.5,.62)+vec3(.02,.025,.04), uRain);
    float lg = step(.985, h21(vec2(floor(uTime*9.),3.)))*uRain;
    c += vec3(.6,.65,.8)*lg*(.4+cm); em += lg*.4;
  }
  // flares
  for (int k=0;k<4;k++){
    if (uFlare[k].z<=0.) continue;
    float d = length(wp-uFlare[k].xy);
    float gl = uFlare[k].z*exp(-d*.14);
    c += vec3(1.,.95,.8)*gl; em += gl*.6;
  }
  c += vec3(1.,.75,.5)*uSkyFlash*(.25+.5*cm);
  // far ridge (drifts as you scroll), then the near skyline with its dead trees and wire
  float far = hz-4.+ (vn(vec2((q.x+uCam.x*.35)*.045, 2.)+uSeed)-.5)*9.;
  if (q.y > far) c = mix(vec3(.13,.07,.075), c, .28);
  if (q.y >= 0. && q.y < 56.){
    float a = texelFetch(uSil, ivec2(clamp(q.x,0.,W-.25)*4., q.y*4.), 0).a;
    if (a>.5){ c = vec3(.055,.04,.04)*(1.+uSkyFlash); em = 0.; }
  } else if (q.y >= 56.) { c = vec3(.04,.03,.03); em = 0.; }
  return c;
}
void main(){
  vec2 fc = vec2(gl_FragCoord.x, uRes.y-gl_FragCoord.y);
  vec2 wp = uCam + fc/uScale;
  vec2 cell = floor(wp), f = wp-cell;
  vec2 tx = floor(wp*4.), tf = floor(f*4.);
  vec3 col; float em = 0.; bool isSky = false;
  float det = uDetail;
  vec3 Lraw = texture(uLight, vec2(wp.x/W, clamp(wp.y,0.5,H-.5)/H)).rgb;
  vec3 L = Lraw*Lraw*4.;
  if (wp.y < 0.) { col = sky(wp, em); isSky = true; }
  else if (wp.y >= H) { col = vec3(0.); isSky = true; }
  else {
    vec4 d = texelFetch(uData, ivec2(clamp(cell.x,0.,W-1.), cell.y), 0);
    int t = int(d.r*255.+.5), fl = int(d.b*255.+.5);
    float shade = fract(d.g*255./8.)*8./7.;
    int wall = fl & 3;
    int tU = matAt(cell+vec2(0.,-1.)), tD = matAt(cell+vec2(0.,1.)), tL = matAt(cell+vec2(-1.,0.)), tR = matAt(cell+vec2(1.,0.));
    bool sU = sol(tU), sD = sol(tD), sL = sol(tL), sR = sol(tR);
    bool solid = sol(t) && t!=11 && t!=18;
    bool marked = (fl & 32) != 0;
    // ragged edges: knock the odd texel out of soft earth where it meets the air
    if (solid && soft(t) && det>.5 && !marked){
      float hh = h21(tx+uSeed);
      if ((tf.y==0. && !sU && hh<.42) || (tf.y==3. && !sD && hh<.3) || (tf.x==0. && !sL && hh<.36) || (tf.x==3. && !sR && hh<.36)) solid = false;
    }
    if (!solid){
      // ---- open space: back wall, bracing, ladders, water, fire, lamps
      bool room = (t==11 || t==18);
      if (wall==0 && !room && !sol(t)) { col = sky(wp, em); isSky = true; }
      else {
        if (room) col = vec3(.115,.082,.058)*(.82+.36*h21(tx+5.7));
        else col = wallCol(wall==0?1:wall, tx);
        col = mix(col*1.0, col, det);
        // contact shadow where the wall meets solid earth
        vec2 qf = (tf+.5)/4.;
        float ao = 0.;
        if (sL) ao = max(ao, 1.-qf.x*1.4); if (sR) ao = max(ao, 1.-(1.-qf.x)*1.4);
        if (sU) ao = max(ao, 1.-qf.y*1.1); if (sD) ao = max(ao, 1.-(1.-qf.y)*1.6);
        col *= 1.-.5*ao*ao;
      }
      if ((fl & 4) != 0) { // background timber bracing
        bool vert = (flagsAt(cell+vec2(0.,-1.))&4)!=0 && (flagsAt(cell+vec2(0.,1.))&4)!=0;
        col = timber(uPal[5]*.8, tx, vert); isSky = false; em = 0.;
      }
      int lad = (fl>>3)&3;
      if (lad==1) { if (tf.x==1.||tf.x==2.) { col = timber(vec3(.52,.37,.21), tx, true); isSky=false; em=0.; } }
      else if (lad==2) { if (tf.y==1.||tf.y==2.) { col = timber(vec3(.44,.31,.18), tx, false); isSky=false; em=0.; } }
      if (tD==15 && tf.y==3. && h21(tx+1.3)>.45) { col = uPal[15]*(1.0+.5*h21(tx)); isSky=false; em=0.; } // grass blades
      if (t==4){
        float n = vn(vec2(tx.x*.3+uTime*.7, tx.y*.5-uTime*.5));
        vec3 wc = uPal[4]*(.75+.5*n);
        col = mix(col*vec3(.45,.7,.95), wc, isSky ? .85 : .6); isSky = false; em = 0.;
        if (tU!=4 && !sU && tf.y==0.) col += vec3(.22,.32,.34)*(.55+.45*sin(tx.x*.8+uTime*3.));
        if (h21(tx+floor(uTime*5.))>.975) col += .07;
      } else if (t==10){
        float n = vn(vec2(tx.x*.55, tx.y*.55+uTime*10.));
        col = mix(vec3(1.,.32,.04), vec3(1.,.86,.36), n); if (n>.78) col = vec3(1.,.97,.8);
        em = 1.; isSky = false;
      } else if (t==16){
        if (tf.x>=1. && tf.x<=2. && tf.y>=1.) { col = vec3(1.,.9,.62); em = 1.; isSky = false; }
        else if (tf.y==0.) { col = vec3(.09,.08,.07); isSky = false; em = 0.; }
        else { col += vec3(.3,.2,.08); }
      }
    } else {
      // ---- solid materials
      vec3 base = uPal[t] + (shade-.5)*2.*uVar[t];
      float n = h21(tx+.7);
      vec3 c = base;
      if (t==1) { c = strata(base, tx/4.)*(.86+.28*n); if (h21(floor(tx/2.)+7.)>.93) c *= 1.32; else if (h21(floor(tx/2.)+3.)>.95) c *= .7; }
      else if (t==2) { c = base*(.9+.2*n); if (sin(tx.y*1.5+vn(tx*.2)*5.)>.84) c *= .88; }
      else if (t==3) { c = base*(.74+.52*floor(vn(tx*.3+11.)*4.)/4.); if (abs(vn(tx*.45+5.)-.5)<.035) c *= .52; if (h21(tx+2.2)>.96) c *= 1.25; }
      else if (t==8) {
        vec3 rock = uPal[3]*(.62+.4*floor(vn(tx*.3+11.)*4.)/4.);
        float nug = vn(tx*.85+uSeed*3.);
        if (nug>.4) { c = base*(.72+.6*h21(tx+4.4)); em = .16; if (h21(tx+floor(uTime*4.)*.37)>.975) { c = vec3(1.,.98,.8); em = 1.; } }
        else c = rock;
      }
      else if (t==5) { c = timber(base, tx, (tU==5||tD==5) && !(tL==5||tR==5)); }
      else if (t==6) { float u = mod((cell.x+mod(cell.y,2.)*1.5)*4.+tf.x, 12.); c = base*(.9+.2*n); if (u<1.) c *= .6; if (tf.y==0.) c *= 1.14; if (tf.y==3.) c *= .72; }
      else if (t==7) { c = base*(.93+.1*n)*(.86+.22*vn(tx*.12+8.)); if (mod(cell.y,6.)==0. && tf.y==0.) c *= .78; if (h21(tx+6.1)>.97) c *= .8; }
      else if (t==9) { float k = h21(floor((tx+vec2(0.,floor(tx.x/2.)))/2.)+1.9); c = base*(.66+.62*k); if (n>.9) c *= .7; }
      else if (t==15) { vec3 soil = strata(uPal[1], tx/4.)*(.86+.28*n); c = (tf.y<2. || !sU) ? base*(.82+.5*n) : mix(base, soil, .6); }
      else if (t==12) { c = base*(.9+.2*n); if (tf.x==0.&&tf.y==0.) c *= 1.5; }
      else if (t==13) { c = base*(.85+.3*n); }
      else if (t==14) { c = base*(.7+.7*floor(vn(tx*.25+2.)*3.)/3.) + vec3(.01,.0,.02); }
      else if (t==17) { c = base*(.9+.2*n); if (mod(tx.x+tx.y,8.)<3.) c = mix(c, vec3(.72,.58,.14), .75); }
      else if (t==20) { // supply crate: planks, iron straps, a stencilled mark
        c = timber(base, tx, false); if (tf.x==0. && !(tL==20)) c *= .55; if (tf.x==3. && !(tR==20)) c *= .55;
        if (tf.y==0. && tU!=20) c = vec3(.2,.2,.22); if (tf.y==3. && tD!=20) c = vec3(.16,.16,.18);
        if (tf.x==1. && tf.y==2. && h21(cell)>.4) c = vec3(.62,.2,.14);
      }
      else if (t==21) { // relic: a pale light that breathes
        float pl = .6+.4*sin(uTime*2.4+cell.x+cell.y);
        float core = 1.-length((f-.5))*1.2;
        c = mix(vec3(.2,.55,.5), vec3(.85,1.,.9), clamp(core*pl+h21(tx+floor(uTime*6.))*.3,0.,1.)); em = .9;
      }
      else if (t==22) { // dud shell: rusted steel, a copper driving band
        c = base*(.8+.3*n); if (h21(tx+9.3)>.7) c = mix(c, vec3(.42,.22,.12), .6);
        if (tD!=22 && tf.y>=2.) c = vec3(.6,.36,.16); if (tU!=22 && tf.y==0.) c *= .6;
        if (!(tL==22) && tf.x==0.) c *= 1.25; if (!(tR==22) && tf.x==3.) c *= .7;
      }
      else if (t==19) { c = base*(.92+.12*n); if (tf.x==0.&&tf.y==1.) c *= 1.45; if (tU!=19 && tf.y==0.) c *= .7; }
      c = mix(base, c, det);
      // bevel: light catches the top edge, the underside falls into shadow
      if (det>.5){
        if (!sU && t!=15) { if (tf.y==0.) c *= 1.3; else if (tf.y==1.) c *= 1.1; }
        if (!sD) { if (tf.y==3.) c *= .68; }
        if (!sL && tf.x==0.) c *= 1.08;
        if (!sR && tf.x==3.) c *= .86;
      }
      // work your miners are doing: cracks spread through earth as they dig it
      if (d.a>0. && t!=10 && h21(floor(tx/1.)+8.8) < d.a*3.) c *= .55;
      if (marked){
        float hatch = step(mod(tx.x+tx.y+floor(uTime*8.), 8.), 1.5);
        c = c*.5 + vec3(.36,.28,.06) + hatch*vec3(.3,.24,.04); em = max(em, .12+hatch*.1);
      }
      col = c;
    }
  }
  if (!isSky){
    float depth = clamp((wp.y-SKY)/300.,0.,1.);
    vec3 amb = vec3(.95,.95,1.)*mix(.64,.44,depth);
    float glow = clamp((wp.y-SKY-60.)/260.,0.,1.);
    vec3 lit = amb + L*1.25;
    vec3 c2 = col*lit + L*col*.25;
    c2 += vec3(.012,.07,.016)*glow*(.7+.5*sin(wp.x*.3+wp.y*.2+uTime*1.8));
    col = mix(c2, col, clamp(em,0.,1.));
  } else {
    col += L*.06;
  }
  // ---- fireballs: a ragged ball of flame that swells and burns out to smoke
  for (int i=0;i<6;i++){
    float a = uBlast[i].w;
    if (a<=0.) continue;
    vec2 q = floor(wp*4.)/4., dd = q-uBlast[i].xy;
    float n = fbm(q*.45 + vec2(float(i)*7.3, -uTime*2.5));
    float rad = uBlast[i].z*(.16+.34*(1.-a))*(.65+.7*n);
    float k = 1.-length(dd*vec2(1.,1.15))/rad;
    if (k>0.){
      float heat = k*(.25+a*1.9);
      vec3 fcol = mix(vec3(.16,.13,.12), vec3(.95,.3,.04), smoothstep(.1,.5,heat));
      fcol = mix(fcol, vec3(1.,.8,.32), smoothstep(.5,.95,heat));
      fcol = mix(fcol, vec3(1.,.98,.86), smoothstep(1.,1.4,heat));
      float al = clamp(k*3.,0.,1.)*clamp(.35+a*1.2,0.,1.);
      col = mix(col, fcol, al); em = max(em*(1.-al), al*smoothstep(.3,.8,heat)); isSky = false;
    }
  }
  // ---- entities (drawn on a 2D canvas each frame), lit by the same light
  vec4 e = texture(uEnt, vec2(gl_FragCoord.x/uRes.x, 1.-gl_FragCoord.y/uRes.y));
  if (e.a > .003){
    vec3 ec = e.rgb/e.a;
    float mn = min(ec.r, min(ec.g, ec.b));
    float eem = clamp(step(.88, ec.r)*step(.14, ec.r-ec.b) + step(.96, mn), 0., 1.);
    float depth = clamp((wp.y-SKY)/300.,0.,1.);
    vec3 lit = vec3(.95,.95,1.)*mix(.74,.58,depth) + L*1.2;
    vec3 el = mix(ec*min(lit, vec3(1.7)), ec, eem);
    col = mix(col, el, e.a);
    em = mix(em, eem, e.a);
  }
  o = vec4(col, clamp(em,0.,1.));
}`;

  const FS_BRIGHT = `#version 300 es
precision highp float;
uniform sampler2D uTex; uniform vec2 uRes; out vec4 o;
void main(){ vec4 c = texture(uTex, gl_FragCoord.xy/uRes);
  float lum = dot(c.rgb, vec3(.3,.59,.11));
  o = vec4(c.rgb*(c.a*1.1 + smoothstep(.72,1.,lum)*.45), 1.); }`;

  const FS_BLUR = `#version 300 es
precision highp float;
uniform sampler2D uTex; uniform vec2 uRes, uDir; out vec4 o;
void main(){ vec2 uv = gl_FragCoord.xy/uRes, s = uDir/uRes;
  vec3 c = texture(uTex, uv).rgb*.227;
  c += (texture(uTex, uv+s*1.385).rgb + texture(uTex, uv-s*1.385).rgb)*.316;
  c += (texture(uTex, uv+s*3.231).rgb + texture(uTex, uv-s*3.231).rgb)*.0703;
  o = vec4(c,1.); }`;

  const FS_POST = `#version 300 es
precision highp float;
uniform sampler2D uScene, uB1, uB2;
uniform vec2 uRes, uShake;
uniform vec4 uWave[6];
uniform float uTime, uHurt, uGrain;
out vec4 o;
float h21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
void main(){
  vec2 uv = gl_FragCoord.xy/uRes + uShake;
  float ca = 0.;
  for (int i=0;i<6;i++){
    if (uWave[i].w<=0.) continue;
    vec2 dd = (gl_FragCoord.xy/uRes - uWave[i].xy)*vec2(1., uRes.y/uRes.x);
    float r = length(dd), w = uWave[i].z;
    float k = uWave[i].w*exp(-pow((r-w)/(.012+w*.22),2.));
    uv -= normalize(dd+1e-5)*k*.02; ca += k;
  }
  vec3 c;
  float off = (.0008*uGrain+ca*.004+length(uShake)*.5);
  c.r = texture(uScene, uv+vec2(off,0.)).r; c.g = texture(uScene, uv).g; c.b = texture(uScene, uv-vec2(off,0.)).b;
  vec3 b = texture(uB1, uv).rgb*.75 + texture(uB2, uv).rgb*.9;
  c += b;
  // grade: lift the warm highlights, cool the shadows
  float lum = dot(c, vec3(.3,.59,.11));
  c = mix(c*vec3(.97,.99,1.04), c*vec3(1.08,1.,.9), smoothstep(.05,.6,lum));
  c = c/(1.+max(lum-.85,0.)*.6);
  vec2 v = gl_FragCoord.xy/uRes-.5;
  c *= 1.-dot(v,v)*.55;
  c += vec3(.5,.02,.0)*uHurt*dot(v,v)*1.6;
  c += (h21(gl_FragCoord.xy+fract(uTime)*91.)-.5)*.035*uGrain;
  o = vec4(c,1.);
}`;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
    return s;
  }
  function program(fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
    const u = {},
      n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let k = 0; k < n; k++) {
      const name = gl.getActiveUniform(p, k).name.replace(/\[0\]$/, '');
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  }
  function tex(w, h, filter, data) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (w) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data || null);
    return t;
  }
  function target(w, h) {
    const t = tex(w, h, gl.LINEAR),
      fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, fb, w, h };
  }

  let P = null,
    tData,
    tLight,
    tEnt,
    tSil,
    fbs = null,
    silSeed = null;
  const data = new Uint8Array(W * H * 4),
    lightPx = new Uint8Array(W * H * 4),
    LR = new Float32Array(W * H),
    LG = new Float32Array(W * H),
    LB = new Float32Array(W * H),
    AT = new Float32Array(NT);
  const ent = document.createElement('canvas'),
    ectx = ent.getContext('2d');
  G.ent = ent;
  const palU = new Float32Array(72),
    varU = new Float32Array(24),
    flareU = new Float32Array(16),
    waveU = new Float32Array(24),
    blastU = new Float32Array(24),
    balls = [];

  function init() {
    P = { scene: program(FS_SCENE), bright: program(FS_BRIGHT), blur: program(FS_BLUR), post: program(FS_POST) };
    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    tData = tex(W, H, gl.NEAREST);
    tLight = tex(W, H, gl.LINEAR);
    tEnt = tex(0, 0, gl.LINEAR);
    tSil = tex(0, 0, gl.NEAREST);
    fbs = null;
    silSeed = null;
    for (let t = 0; t < NT; t++) {
      const c = PAL[t] || [0, 0, 0, 0];
      palU[t * 3] = c[0] / 255;
      palU[t * 3 + 1] = c[1] / 255;
      palU[t * 3 + 2] = c[2] / 255;
      varU[t] = c[3] / 255;
      AT[t] = SOLID[t] ? 0.6 : 0.885;
    }
    AT[WATER] = 0.82;
    AT[HQ] = AT[ROOM] = AT[LAMP] = 0.885;
    AT[TIMBER] = 0.72;
    AT[BED] = 0.3;
    AT[CONC] = AT[DOOR] = 0.5;
    lightPx.fill(255);
    G.ok = true;
  }
  try {
    init();
  } catch (e) {
    console.error('gfx', e);
    glcv.hidden = true;
    return G;
  }
  glcv.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    G.ok = false;
    G.lost = true;
    glcv.hidden = true;
  });
  glcv.addEventListener('webglcontextrestored', () => {
    try {
      init();
      glcv.hidden = false;
      G.lost = false;
    } catch (e) {}
  });

  // ---------- the skyline: dead trees, wire pickets and a ruin, drawn once per map at four texels a cell
  function buildSil() {
    const c = document.createElement('canvas');
    c.width = W * 4;
    c.height = 56 * 4;
    const x2 = c.getContext('2d'),
      r = mulberry(seed * 7 + 3);
    const hill = x => (SKY - 7 + fbm(x * 0.05, 0, seed + 400, 2) * 6 - 2) * 4;
    x2.fillStyle = '#fff';
    for (let x = 0; x < W * 4; x++) {
      const y = Math.floor(hill(x / 4));
      x2.fillRect(x, y, 1, 56 * 4 - y);
    }
    for (let k = 0; k < 9; k++) {
      // shell-stripped trees
      const tx = 16 + ((r() * (W * 4 - 32)) | 0),
        base = Math.floor(hill(tx / 4)),
        th = 22 + ((r() * 34) | 0);
      x2.fillRect(tx, base - th, 2, th);
      x2.fillRect(tx - 1, base - 6, 4, 6);
      for (let b = 0; b < 4; b++) {
        const by = base - th + 4 + ((r() * (th - 12)) | 0),
          d = r() < 0.5 ? -1 : 1,
          bl = 4 + ((r() * 9) | 0);
        for (let j = 1; j <= bl; j++) x2.fillRect(tx + d * j + (d < 0 ? 0 : 1), by - ((j * (0.5 + r() * 0.2)) | 0), 1, j < 3 ? 2 : 1);
      }
    }
    // a ruined farmhouse: one gable still standing
    const hx = 60 + ((r() * (W * 4 - 160)) | 0),
      hb = Math.floor(hill(hx / 4 + 4));
    x2.fillRect(hx, hb - 20, 34, 22);
    x2.beginPath();
    x2.moveTo(hx, hb - 20);
    x2.lineTo(hx + 9, hb - 34);
    x2.lineTo(hx + 12, hb - 26);
    x2.lineTo(hx + 17, hb - 30);
    x2.lineTo(hx + 20, hb - 20);
    x2.fill();
    x2.clearRect(hx + 6, hb - 14, 5, 7);
    x2.clearRect(hx + 22, hb - 20, 12, 6 + ((r() * 6) | 0));
    x2.clearRect(hx + 24, hb - 12, 4, 6);
    // wire: pickets with sagging strands between them
    let px0 = 6,
      py0 = Math.floor(hill(px0 / 4));
    for (let x = 6; x < W * 4; ) {
      const nx = x + 26 + ((r() * 18) | 0),
        b0 = Math.floor(hill(x / 4)),
        b1 = Math.floor(hill(nx / 4));
      x2.fillRect(x, b0 - 11, 1, 11);
      x2.fillRect(x - 2, b0 - 9, 5, 1);
      if (r() < 0.8)
        for (let j = 0; j <= nx - x; j++) {
          const u = j / (nx - x),
            y = b0 - 9 + (b1 - b0) * u + Math.sin(u * 3.14) * 3;
          if (j % 5 !== 4) x2.fillRect(x + j, y | 0, 1, 1);
          if (j % 7 === 3) x2.fillRect(x + j, (y | 0) + 3 + (j % 2), 1, 1);
        }
      x = nx;
    }
    gl.bindTexture(gl.TEXTURE_2D, tSil);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    silSeed = seed;
  }

  // ---------- lighting: seed the light sources, then let light flood through open space and die in the earth
  function seedLight(x, y, r, gg, b, n0, n1) {
    x |= 0;
    y |= 0;
    if (x < 0 || x >= W || y < n0 || y >= n1) return;
    const i = y * W + x;
    if (r > LR[i]) LR[i] = r;
    if (gg > LG[i]) LG[i] = gg;
    if (b > LB[i]) LB[i] = b;
  }
  function sweep(L, n0, n1) {
    const D = 0.94;
    for (let it = 0; it < 2; it++) {
      for (let y = n0; y < n1; y++) {
        let i = y * W;
        const up = y > n0;
        for (let x = 0; x < W; x++, i++) {
          let v = x > 0 ? L[i - 1] : 0;
          if (up) {
            const u = L[i - W];
            if (u > v) v = u;
            if (x > 0) {
              const a = L[i - W - 1] * D;
              if (a > v) v = a;
            }
            if (x < W - 1) {
              const a = L[i - W + 1] * D;
              if (a > v) v = a;
            }
          }
          v *= AT[g[i]];
          if (v > L[i]) L[i] = v;
        }
      }
      for (let y = n1 - 1; y >= n0; y--) {
        let i = y * W + W - 1;
        const dn = y < n1 - 1;
        for (let x = W - 1; x >= 0; x--, i--) {
          let v = x < W - 1 ? L[i + 1] : 0;
          if (dn) {
            const u = L[i + W];
            if (u > v) v = u;
            if (x > 0) {
              const a = L[i + W - 1] * D;
              if (a > v) v = a;
            }
            if (x < W - 1) {
              const a = L[i + W + 1] * D;
              if (a > v) v = a;
            }
          }
          v *= AT[g[i]];
          if (v > L[i]) L[i] = v;
        }
      }
    }
  }
  let skyFlash = 0;
  function computeLight(n0, n1) {
    LR.fill(0, n0 * W, n1 * W);
    LG.fill(0, n0 * W, n1 * W);
    LB.fill(0, n0 * W, n1 * W);
    const storm = rainUntil > game.t ? 1 : 0;
    let sr = storm ? 0.3 : 0.74,
      sg = storm ? 0.34 : 0.5,
      sb = storm ? 0.46 : 0.42;
    let fb = 0;
    for (const f of flashes) if (f.y < SKY + 30) fb = Math.max(fb, ((f.r / 14) * f.life) / f.max);
    for (const f of flares) fb = Math.max(fb, 0.5);
    skyFlash += (Math.min(1.5, fb) - skyFlash) * 0.5;
    sr += skyFlash * 0.7;
    sg += skyFlash * 0.55;
    sb += skyFlash * 0.4;
    let fires = 0;
    for (let y = n0; y < n1; y++) {
      let i = y * W;
      for (let x = 0; x < W; x++, i++) {
        const t = g[i];
        if (t === E) {
          if (bgc[i] === 0 && !secret[i]) {
            LR[i] = sr;
            LG[i] = sg;
            LB[i] = sb;
          }
        } else if (t === RELIC) {
          const k = 1.1 + 0.4 * Math.sin(tick * 0.04 + x);
          LR[i] = k * 0.55;
          LG[i] = k;
          LB[i] = k * 0.85;
        } else if (t === LAMP) {
          LR[i] = 1.9;
          LG[i] = 1.4;
          LB[i] = 0.8;
        } else if (t === FIRE && ((x + y) & 1) === 0 && fires < 400) {
          fires++;
          const k = 1.1 + rand() * 0.5;
          LR[i] = k * 1.3;
          LG[i] = k * 0.62;
          LB[i] = k * 0.16;
        }
      }
    }
    for (const gn of gens) {
      const k = gn.oc ? 2.6 + rand() * 0.8 : 1.7;
      seedLight(gn.x + gn.w / 2, gn.y + 2, k, k * (gn.oc ? 0.9 : 0.78), k * (gn.oc ? 0.8 : 0.42), n0, n1);
    }
    for (const r of rooms) {
      const h = r.kind === 'hospital';
      seedLight(r.x + r.w / 2, r.y + 1, h ? 1.5 : 1.6, h ? 1.45 : 1.2, h ? 1.3 : 0.65, n0, n1);
    }
    for (const f of flashes) {
      const k = Math.min(9, (f.r / 5) * (f.life / f.max) * 2.2);
      for (let a = 0; a < 4; a++)
        seedLight(f.x + (a & 1 ? 1 : -1), f.y + (a & 2 ? 1 : -1), k, k * 0.72, k * 0.38, n0, n1);
    }
    for (const f of flares) seedLight(f.x, f.y, 3.2, 3, 2.5, n0, n1);
    for (const b of batteries) if (!b.done) seedLight(b.x + b.w / 2, b.y - b.h + 2, b.fuse ? 2.4 : 1.5, 0.35, 0.25, n0, n1);
    for (const m of mgs) if (m.flash) seedLight(m.x + 2.5, m.y - 1, 2.2, 1.7, 0.9, n0, n1);
    for (const d of diggers) if (!d.down) seedLight(d.fx + 0.5, d.fy - 3, 1.05, 0.9, 0.6, n0, n1);
    for (const m of medics) seedLight(m.fx + 0.5, m.fy - 3, 0.8, 0.8, 0.7, n0, n1);
    for (const d of drills) seedLight(d.x + DRILL_W / 2, d.y - 2, 1.1, 1, 0.75, n0, n1);
    for (const s2 of shells)
      if (isMet(s2.kind)) seedLight(s2.x, s2.y, 3, 1.9, 0.8, n0, n1);
      else if (s2.kind === 'driller') seedLight(s2.x, s2.y, 1.6, 1.1, 0.3, n0, n1);
    for (const sd of soldiers) if (sd.tun && sd.fuse) seedLight(sd.x, sd.y, 1.6, 0.3, 0.2, n0, n1);
    sweep(LR, n0, n1);
    sweep(LG, n0, n1);
    sweep(LB, n0, n1);
    for (let i = n0 * W, j = i * 4, e = n1 * W; i < e; i++, j += 4) {
      let r = LR[i],
        gg = LG[i],
        b = LB[i];
      lightPx[j] = r >= 4 ? 255 : Math.sqrt(r * 0.25) * 255;
      lightPx[j + 1] = gg >= 4 ? 255 : Math.sqrt(gg * 0.25) * 255;
      lightPx[j + 2] = b >= 4 ? 255 : Math.sqrt(b * 0.25) * 255;
    }
    gl.bindTexture(gl.TEXTURE_2D, tLight);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, n0, W, n1 - n0, gl.RGBA, gl.UNSIGNED_BYTE, lightPx.subarray(n0 * W * 4, n1 * W * 4));
  }
  function packData(n0, n1) {
    for (let i = n0 * W, j = i * 4, e = n1 * W; i < e; i++, j += 4) {
      let t = g[i],
        fl = bgc[i] & 3;
      if (t === E) {
        if (secret[i]) {
          t = SOIL;
          fl = 1;
        } else {
          if (prop[i]) fl |= 4;
          fl |= (ladder[i] & 3) << 3;
        }
      } else if (t === WATER && prop[i]) fl |= 4;
      if (mark[i]) fl |= 32;
      data[j] = t;
      data[j + 1] = sh[i];
      data[j + 2] = fl;
      data[j + 3] = t === FIRE || !DIGT[t] ? 0 : hp[i];
    }
    gl.bindTexture(gl.TEXTURE_2D, tData);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, n0, W, n1 - n0, gl.RGBA, gl.UNSIGNED_BYTE, data.subarray(n0 * W * 4, n1 * W * 4));
  }

  function sizeTargets() {
    const rs = (dpr > 2 ? 2 / dpr : 1) * G.q,
      sw = Math.max(2, Math.round(cv.width * rs)),
      shh = Math.max(2, Math.round(cv.height * rs));
    if (glcv.width !== cv.width || glcv.height !== cv.height) {
      glcv.width = cv.width;
      glcv.height = cv.height;
    }
    if (!fbs || fbs.scene.w !== sw || fbs.scene.h !== shh) {
      if (fbs) for (const k in fbs) {
        gl.deleteTexture(fbs[k].t);
        gl.deleteFramebuffer(fbs[k].fb);
      }
      const w4 = Math.max(2, sw >> 2),
        h4 = Math.max(2, shh >> 2),
        w8 = Math.max(2, sw >> 3),
        h8 = Math.max(2, shh >> 3);
      fbs = { scene: target(sw, shh), a1: target(w4, h4), a2: target(w4, h4), b1: target(w8, h8), b2: target(w8, h8) };
    }
    const ek = dpr >= 2 ? 0.5 : 1,
      ew = Math.max(2, Math.round(cv.width * ek)),
      eh = Math.max(2, Math.round(cv.height * ek));
    if (ent.width !== ew || ent.height !== eh) {
      ent.width = ew;
      ent.height = eh;
    }
    return ek;
  }
  function pass(prog, fb, w, h) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(0, 0, w, h);
    gl.useProgram(prog.p);
    if (prog.u.uRes) gl.uniform2f(prog.u.uRes, w, h);
  }
  function bind(unit, t, loc) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(loc, unit);
  }
  let clock = 0,
    lastNow = 0,
    frameK = 0;
  G.hurt = 0;
  G.flat = false; // replay frames: plain cell colours, no grain, so the GIF stays clean pixel art
  G.q = 1; // resolution scale; drops a notch if the phone can't hold the frame rate
  let slow = 0,
    fast = 0;
  G.render = function () {
    const ek = sizeTargets();
    if (silSeed !== seed) buildSil();
    const now = performance.now();
    if (state !== 'pause') clock += Math.min(0.1, (now - lastNow) / 1000);
    // quality governor: a run of long frames lowers the internal resolution (the screen stays sharp enough; lighting hides it)
    const gap = now - lastNow;
    if (gap < 200 && state === 'play') {
      if (gap > 25) slow++;
      else fast++;
      if (slow + fast >= 120) {
        if (slow > 70 && G.q > 0.5) G.q -= 0.25;
        slow = fast = 0;
      }
    }
    lastNow = now;
    frameK++;
    // --- entities onto their own canvas, at the same camera
    const real = scale,
      es = scale * ek;
    ectx.setTransform(1, 0, 0, 1, 0, 0);
    ectx.clearRect(0, 0, ent.width, ent.height);
    ectx.save();
    ectx.translate(-cam.x * es, -cam.y * es);
    ectx.imageSmoothingEnabled = false;
    const keep = ctx;
    ctx = ectx;
    scale = es;
    try {
      drawEntities(es);
    } finally {
      scale = real;
      ctx = keep;
      ectx.restore();
    }
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tEnt);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ent);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    // --- world data and light for the rows on screen (plus a margin so light can flood in from off-screen)
    const rows = Math.ceil(cv.height / scale) + 2,
      y0 = Math.floor(cam.y);
    const d0 = Math.max(0, Math.min(H - 1, y0 - 2)),
      d1 = Math.max(d0 + 1, Math.min(H, y0 + rows + 2));
    packData(d0, d1);
    const n0 = Math.max(0, Math.min(H - 1, y0 - 34)),
      n1 = Math.max(n0 + 1, Math.min(H, y0 + rows + 34));
    if (G.q >= 1 || frameK & 1 || flashes.length) computeLight(n0, n1);
    // --- scene
    const S = fbs.scene,
      sp = P.scene,
      ss = (scale * S.w) / cv.width;
    pass(sp, S.fb, S.w, S.h);
    bind(0, tData, sp.u.uData);
    bind(1, tLight, sp.u.uLight);
    bind(2, tEnt, sp.u.uEnt);
    bind(3, tSil, sp.u.uSil);
    gl.uniform2f(sp.u.uCam, cam.x, cam.y);
    gl.uniform1f(sp.u.uScale, ss);
    gl.uniform1f(sp.u.uTime, clock);
    gl.uniform1f(sp.u.uSeed, (seed % 997) * 0.37);
    gl.uniform1f(sp.u.uRain, rainUntil > game.t ? 1 : 0);
    gl.uniform1f(sp.u.uSkyFlash, skyFlash);
    gl.uniform1f(sp.u.uDetail, G.flat ? 0 : Math.max(0, Math.min(1, (ss - 2.4) / 2.2)));
    gl.uniform3fv(sp.u.uPal, palU);
    gl.uniform1fv(sp.u.uVar, varU);
    flareU.fill(0);
    for (let k = 0; k < Math.min(4, flares.length); k++) {
      flareU[k * 4] = flares[k].x;
      flareU[k * 4 + 1] = flares[k].y;
      flareU[k * 4 + 2] = 1;
    }
    gl.uniform4fv(sp.u.uFlare, flareU);
    blastU.fill(0);
    for (const f of flashes)
      if (!f.fb) {
        f.fb = 1; // each blast gets a fireball that outlives its flash
        if (!f.cold && f.r >= 12 && f.life > f.max * 0.6) balls.push({ x: f.x, y: f.y, r: f.r, t: 0, max: 22 + f.r * 0.35 });
      }
    if (balls.length > 6) balls.splice(0, balls.length - 6);
    for (let k = balls.length - 1; k >= 0; k--) {
      const f = balls[k];
      if (state !== 'paused') f.t++;
      if (f.t >= f.max) {
        balls.splice(k, 1);
        continue;
      }
    }
    balls.forEach((f, n) => {
      blastU[n * 4] = f.x;
      blastU[n * 4 + 1] = f.y - f.t * 0.06; // the smoke lifts
      blastU[n * 4 + 2] = f.r;
      blastU[n * 4 + 3] = 1 - f.t / f.max;
    });
    gl.uniform4fv(sp.u.uBlast, blastU);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // --- bloom: bright bits, blurred at two sizes
    pass(P.bright, fbs.a1.fb, fbs.a1.w, fbs.a1.h);
    bind(0, S.t, P.bright.u.uTex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const blur = (src, dst, dx, dy) => {
      pass(P.blur, dst.fb, dst.w, dst.h);
      bind(0, src.t, P.blur.u.uTex);
      gl.uniform2f(P.blur.u.uDir, dx, dy);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    blur(fbs.a1, fbs.a2, 1, 0);
    blur(fbs.a2, fbs.a1, 0, 1);
    blur(fbs.a1, fbs.b2, 1, 0);
    blur(fbs.b2, fbs.b1, 0, 1.6);
    blur(fbs.b1, fbs.b2, 1.6, 0);
    blur(fbs.b2, fbs.b1, 0, 1);
    // --- to the screen: shockwaves, bloom, grade, vignette, grain
    const pp = P.post;
    pass(pp, null, glcv.width, glcv.height);
    bind(0, S.t, pp.u.uScene);
    bind(1, fbs.a1.t, pp.u.uB1);
    bind(2, fbs.b1.t, pp.u.uB2);
    gl.uniform1f(pp.u.uTime, clock);
    const sk = shake ? shake * dpr : 0;
    gl.uniform2f(pp.u.uShake, sk ? ((rand() - 0.5) * sk) / cv.width : 0, sk ? ((rand() - 0.5) * sk) / cv.height : 0);
    waveU.fill(0);
    let wn = 0;
    for (let k = flashes.length - 1; k >= 0 && wn < 6; k--) {
      const f = flashes[k];
      if (f.r < 7) continue;
      const a = 1 - f.life / f.max;
      waveU[wn * 4] = ((f.x - cam.x) * scale) / cv.width;
      waveU[wn * 4 + 1] = 1 - ((f.y - cam.y) * scale) / cv.height;
      waveU[wn * 4 + 2] = ((f.r * (0.4 + a * 2.6)) * scale) / cv.width;
      waveU[wn * 4 + 3] = Math.min(1.4, f.r / 16) * (1 - a) * (1 - a);
      wn++;
    }
    gl.uniform4fv(pp.u.uWave, waveU);
    G.hurt *= 0.94;
    gl.uniform1f(pp.u.uHurt, G.hurt);
    gl.uniform1f(pp.u.uGrain, G.flat ? 0 : 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  return G;
})();
