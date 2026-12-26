// SAPPER — gfx3d.js
// The Three.js renderer: the bunker as a lit 3D cutaway.
//  - The cell grid is a slab of earth with real depth. One shader marches each pixel's ray through the slab, so you see
//    the cut face, the floors and side walls of every tunnel and the back wall set behind them, per pixel, with no meshes
//    to rebuild when sand moves.
//  - The camera is an off-axis perspective looking slightly down: the dig plane (z = 0) maps to the screen exactly as the
//    2D camera does, so touches, dig marks and labels still land on the same cells; everything behind it has parallax.
//  - Buildings, people, shells and debris are real boxes (one instanced batch), smoke/fire/glows are instanced billboards.
//  - Light is the flood-filled light map (it dies in earth, floods through air), shaded by surface direction, in HDR,
//    then bloom, a filmic shoulder, grade and grain.
// models3d.js fills the batches (what things look like); this file owns the pipeline. If Three or WebGL2 is missing, or
// with ?gl2d, gfx.js (flat WebGL) takes over; with ?nogl the canvas renderer does.
// Loaded as a plain <script> in the order listed in index.html; all files share one global scope.
'use strict';

const gfx3d = (function () {
  let glcv = document.getElementById('gl');
  const G = { ok: false, canvas: glcv, lost: false, is3d: true };
  if (!glcv || typeof THREE === 'undefined' || /[?&](nogl|gl2d)\b/.test(location.search)) return G;

  const DEPTH = 6, // how thick the slab of earth is, in cells
    CAMD = 800, // camera distance from the dig plane, in cells
    KY0 = 0.24; // how far down the camera looks at the top edge of the screen (shear per cell of depth)
  G.DEPTH = DEPTH;

  let renderer = null;
  try {
    renderer = new THREE.WebGLRenderer({ canvas: glcv, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!renderer.capabilities.isWebGL2) throw new Error('no webgl2');
  } catch (e) {
    // hand a clean canvas to the flat renderer (a canvas keeps the first context type it was asked for)
    if (renderer) renderer.dispose();
    const n = glcv.cloneNode(false);
    glcv.replaceWith(n);
    return G;
  }
  if (THREE.ColorManagement) THREE.ColorManagement.enabled = false;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.autoClear = false;
  renderer.info.autoReset = false; // counted over the whole frame, for info()
  renderer.setPixelRatio(1);
  const HDR = renderer.extensions.has('EXT_color_buffer_half_float') || renderer.extensions.has('EXT_color_buffer_float');
  const RTT = HDR ? THREE.HalfFloatType : THREE.UnsignedByteType;

  // ---------- shader pieces
  const NOISE = `
float h21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1.,0.)),f.x), mix(h21(i+vec2(0.,1.)),h21(i+vec2(1.,1.)),f.x), f.y); }
// value noise with its slope (x value, yz gradient)
vec3 vnd(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.-2.*f), du=6.*f*(1.-f);
  float a=h21(i), b=h21(i+vec2(1.,0.)), c=h21(i+vec2(0.,1.)), d=h21(i+vec2(1.,1.)), k=a-b-c+d;
  return vec3(a+(b-a)*u.x+(c-a)*u.y+k*u.x*u.y, du*vec2((b-a)+k*u.y, (c-a)+k*u.x)); }
vec2 h22(vec2 p){ float n = h21(p); return vec2(n, h21(p+n*17.+19.19)); }
// broken stone: flat facets, each tilted its own way. x height, yz slope; edge is the distance to the nearest crease
vec3 facet(vec2 p, float tilt, out float edge, out float id){
  vec2 g=floor(p), f=fract(p); float d1=9., d2=9.; vec2 best=vec2(0.), bc=vec2(0.);
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 o=vec2(float(i),float(j)); vec2 r=o+h22(g+o)-f; float d=dot(r,r); if(d<d1){ d2=d1; d1=d; best=r; bc=g+o; } else if(d<d2) d2=d; }
  edge = sqrt(d2)-sqrt(d1); id = h21(bc+3.3);
  vec2 dn = (h22(bc+7.7)-.5)*2.*tilt;
  return vec3(id*.6 - dot(best, dn), dn);
}
float fbm(vec2 p){ float a=.5,t=0.; for(int k=0;k<4;k++){ t+=a*vn(p); p=p*2.03+17.; a*=.5; } return t/.9375; }
`;
  const LIGHT = `
uniform sampler2D uLight;
vec3 Lat(vec2 p){ vec3 r = texture2D(uLight, vec2(clamp(p.x,.5,191.5)/192., clamp(p.y,.5,439.5)/440.)).rgb; return r*r*4.; }
float lum(vec3 c){ return dot(c, vec3(.3,.59,.11)); }
// which way the light is coming from, read off the slope of the light map (y points down)
vec2 Ldir(vec2 p){
  vec2 gr = vec2(lum(Lat(p+vec2(1.6,0.)))-lum(Lat(p-vec2(1.6,0.))), lum(Lat(p+vec2(0.,1.6)))-lum(Lat(p-vec2(0.,1.6))));
  return gr/(length(gr)+.04);
}
`;

  // ---------- the slab: every pixel's ray marched through the cell grid
  const VS_SLAB = `
uniform vec4 uRect;
varying vec2 vW;
void main(){
  vW = uRect.xy + position.xy*uRect.zw;
  gl_Position = projectionMatrix * viewMatrix * vec4(vW.x, -vW.y, 0., 1.);
}`;
  const FS_SLAB = `
precision highp float; precision highp int;
uniform sampler2D uData;
uniform vec3 uC;      // the camera: x, y (cells, y down) and distance from the dig plane
uniform vec2 uNF;
uniform float uT, uTime, uSeed, uDetail, uGrad, uSculpt;
uniform vec3 uPal[24];
uniform float uVar[24];
varying vec2 vW;
const float W=192., H=440., SKY=44.;
${NOISE}
${LIGHT}
vec4 cellAt(vec2 c){
  if (c.y < 0.) return vec4(0.,0.,64./255.,0.);
  if (c.y >= H) return vec4(14./255.,0.,2./255.,0.);
  c.x = clamp(c.x, 0., W-1.);
  return texelFetch(uData, ivec2(c), 0);
}
int tOf(vec4 d){ return int(d.r*255.+.5); }
int fOf(vec4 d){ return int(d.b*255.+.5); }
bool isOpen(vec4 d){ return (fOf(d) & 64) != 0; }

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
vec3 wallCol(int w, vec2 tx, vec2 q){
  float n = h21(tx+3.1);
  vec3 c;
  if (w==2){ c = vec3(.17,.17,.195); c *= .78+.5*floor(vn(tx*.3+11.)*4.)/4.; if (abs(vn(tx*.45+5.)-.5)<.035) c *= .55; }
  else if (w==3){ c = vec3(.31,.25,.16)*(.88+.24*n); if (sin(tx.y*1.5+vn(tx*.2)*5.)>.86) c *= .86; }
  else { c = strata(vec3(.19,.135,.095), q)*(.8+.34*n); if (h21(floor(tx/2.)+9.)>.94) c *= 1.4; }
  return c;
}
// the colour of one texel of a solid material. tf is the texel inside its cell (0..3); tU..tR the neighbouring materials
vec3 matCol(int t, vec2 tx, vec2 tf, vec2 cell, float shade, int tU, int tD, int tL, int tR, bool sU, out float em){
  vec3 base = uPal[t] + (shade-.5)*2.*uVar[t];
  float n = h21(tx+.7);
  vec3 c = base; em = 0.;
  if (t==1) {
    c = strata(base, tx/4.)*(.84+.3*n)*(.8+.4*vn(tx*.1+3.));
    vec2 blk = floor(tx/2.), bp = mod(tx,2.);
    float hb = h21(blk+7.);
    if (hb>.95) { c = mix(c, vec3(.34,.31,.28), .7)*(bp==vec2(0.) ? 1.45 : bp==vec2(1.) ? .62 : 1.); }        // pebbles, lit from the top left
    else if (h21(blk+vec2(-1.,-1.)+7.)>.95 && bp==vec2(0.)) c *= .7;                                          // and their shadows
    else if (hb<.04) c *= .68;
    float dsurf = tx.y/4. - SKY;
    if (dsurf < 22. && abs(fract(tx.x/27. + sin(tx.y*.19 + floor(tx.x/27.)*5.)*.07) - .5) < .02*(1.-dsurf/22.)+.004) c = vec3(.2,.13,.08);   // roots
    vec2 big = floor(tx/20.), l = mod(tx,20.);
    float hm = h21(big+uSeed);
    if (hm>.955) {                                                                                             // a bone, a helmet, a rusted tin
      if (hm>.985) { if ((l.y==9. && l.x>=6. && l.x<=12.) || ((l.x==5.||l.x==13.) && (l.y==8.||l.y==10.))) c = vec3(.74,.7,.58); }
      else if (hm>.97) { if ((l.y==8. && l.x>=8. && l.x<=11.) || (l.y==9. && l.x>=7. && l.x<=12.)) c = vec3(.27,.3,.22)*(l.y==8. ? 1.3 : 1.); else if (l.y==10. && l.x>=6. && l.x<=13.) c = vec3(.17,.19,.14); }
      else if (l.x>=8. && l.x<=10. && l.y>=7. && l.y<=11.) c = (l.y==7.||l.y==11.) ? vec3(.3,.3,.32) : vec3(.42,.2,.11);
    }
  }
  else if (t==2) { c = base*(.88+.2*n)*(.86+.24*vn(tx*.13+9.)); if (sin(tx.y*1.5+vn(tx*.2)*5.)>.84) c *= .86; }
  else if (t==3) {
    float p0 = floor(vn(tx*.3+11.)*4.), p1 = floor(vn((tx-1.)*.3+11.)*4.);
    c = base*(.74+.52*p0/4.)*(1.+.2*clamp(p0-p1,-1.,1.));                       // slabs of rock, their edges lit from the top left
    if (abs(vn(tx*.45+5.)-.5)<.035) c *= .5; if (h21(tx+2.2)>.96) c *= 1.25;
  }
  else if (t==8) {
    float p0 = floor(vn(tx*.3+11.)*4.), p1 = floor(vn((tx-1.)*.3+11.)*4.);
    vec3 rock = uPal[3]*(.62+.4*p0/4.)*(1.+.2*clamp(p0-p1,-1.,1.));
    float nug = vn(tx*.85+uSeed*3.);
    if (nug>.4) { c = base*(.72+.6*h21(tx+4.4))*(vn((tx-1.)*.85+uSeed*3.)<=.4 ? 1.4 : 1.); em = .12; if (h21(tx+floor(uTime*4.)*.37)>.975) { c = vec3(1.,.98,.8); em = 1.; } }
    else c = rock;
  }
  else if (t==5) { c = timber(base, tx, (tU==5||tD==5) && !(tL==5||tR==5)); }
  else if (t==6) { float u = mod((cell.x+mod(cell.y,2.)*1.5)*4.+tf.x, 12.); c = base*(.9+.2*n); if (u<1.) c *= .6; if (tf.y==0.) c *= 1.14; if (tf.y==3.) c *= .72; }
  else if (t==7) { c = base*(.93+.1*n)*(.86+.22*vn(tx*.12+8.)); if (mod(cell.y,6.)==0. && tf.y==0.) c *= .78; if (h21(tx+6.1)>.97) c *= .8; }
  else if (t==9) { float k = h21(floor((tx+vec2(0.,floor(tx.x/2.)))/2.)+1.9); c = base*(.66+.62*k); if (n>.9) c *= .7; }
  else if (t==15) { vec3 soil = strata(uPal[1], tx/4.)*(.86+.28*n); c = (tf.y<2. || !sU) ? base*(.82+.5*n) : mix(base, soil, .6); }
  else if (t==14) { c = base*(.7+.7*floor(vn(tx*.25+2.)*3.)/3.) + vec3(.01,.0,.02); }
  else if (t==20) {
    c = timber(base, tx, false); if (tf.x==0. && !(tL==20)) c *= .55; if (tf.x==3. && !(tR==20)) c *= .55;
    if (tf.y==0. && tU!=20) c = vec3(.2,.2,.22); if (tf.y==3. && tD!=20) c = vec3(.16,.16,.18);
    if (tf.x==1. && tf.y==2. && h21(cell)>.4) c = vec3(.62,.2,.14);
  }
  else if (t==21) {
    float pl = .6+.4*sin(uTime*2.4+cell.x+cell.y);
    c = mix(vec3(.2,.55,.5), vec3(.85,1.,.9), clamp(pl*.7+h21(tx+floor(uTime*6.))*.3,0.,1.)); em = 1.;
  }
  else if (t==22) {
    c = base*(.8+.3*n); if (h21(tx+9.3)>.7) c = mix(c, vec3(.42,.22,.12), .6);
    if (tD!=22 && tf.y>=2.) c = vec3(.6,.36,.16); if (tU!=22 && tf.y==0.) c *= .6;
    if (!(tL==22) && tf.x==0.) c *= 1.25; if (!(tR==22) && tf.x==3.) c *= .7;
  }
  else if (t==19) { c = base*(.92+.12*n); if (tf.x==0.&&tf.y==1.) c *= 1.45; if (tU!=19 && tf.y==0.) c *= .7; }
  return mix(base, c, uDetail);
}
// how far a material stands proud of the cut face: rock and timber jut out, soil sits back, loose sand has run out
float proud(int t){ return t==3||t==8||t==14||t==22 ? 1. : t==5||t==7||t==19||t==20||t==6 ? 1.2 : t==9 ? .5 : t==2 ? -.7 : 0.; }
float prd(vec4 d){ return isOpen(d) ? -2.4 : proud(tOf(d)); }
bool natural(int t){ return t==1||t==2||t==3||t==8||t==9||t==14||t==15; }
bool sculpted(int t){ return natural(t)||t==6||t==7; }
// the earth as a thing with a surface: colour, shine and relief (x height, yz slope) of a material at a point, in cells
vec3 faceMat(int t, vec2 p, float shade, out vec3 alb, out float spec, out float em){
  vec3 base = uPal[t] + (shade-.5)*2.*uVar[t];
  alb = base; spec = 0.; em = 0.;
  vec3 h = vec3(0.);
  if (t==1 || t==15){
    vec3 a = vnd(p*.8+3.), b = vnd(p*2.6+11.);
    h = vec3(a.x*.55+b.x*.2, a.yz*.44 + b.yz*.52);
    alb = strata(t==15 ? uPal[1] : base, p)*(.72+.46*a.x)*(.9+.2*b.x);
    float s = 2.3; vec2 g = floor(p/s); float hs = h21(g+uSeed+2.);
    if (hs>.72){                                           // stones bedded in the clay
      vec2 c = (g+.3+.4*h22(g+1.7))*s; float r = s*(.13+.16*fract(hs*7.3));
      vec2 dd = p-c; float d = length(dd)/r;
      if (d<1.){ float z = sqrt(1.-d*d); h.x += z*r*1.1; h.yz += -dd/(r*max(z,.3))*1.1; alb = mix(vec3(.30,.285,.27), vec3(.44,.38,.31), fract(hs*3.1))*(.8+.3*b.x); spec = .3; }
      else if (d<1.4) alb *= .7;
    }
    float dsurf = p.y - SKY;
    if (dsurf < 24.){                                      // roots feeling their way down
      float rr = abs(fract(p.x/6.75 + sin(p.y*.76 + floor(p.x/6.75)*5.)*.07) - .5)*6.75, rw = .22*(1.-dsurf/24.)+.05;
      if (rr < rw){ alb = vec3(.23,.15,.09)*(1.3-rr/rw*.6); h.x += .3; }
    }
    if (t==15){ float bl = sin(p.x*11.+b.x*9.); alb = mix(alb, base*(.7+.6*b.x)*(1.+.25*bl), .8); h.yz.x += bl*.5; }
  } else if (t==2){
    vec3 a = vnd(p*.7+9.), b = vnd(p*5.+2.);
    float ph = p.y*5.5 + a.x*7., rp = sin(ph);
    h = vec3(rp*.06 + b.x*.07, vec2(a.y*4.9, 5.5+a.z*4.9)*cos(ph)*.035 + b.yz*.22);
    alb = base*(.84+.22*a.x)*(1.+.05*rp); spec = .3*step(.86, b.x);
  } else if (t==3 || t==8 || t==14 || t==9){
    float sc = t==9 ? 1.5 : t==14 ? .4 : .62, e, id;
    vec3 f = facet(p*sc+11., t==9 ? .7 : .42, e, id);
    vec3 fine = vnd(p*4.+1.);
    h = vec3(f.x/sc + fine.x*.04, f.yz + fine.yz*.16);
    alb = (t==8 ? uPal[3] : base)*(.86+.22*id)*(.94+.12*fine.x)*(.68+.32*smoothstep(0.,.14,e));
    spec = t==9 ? .08 : .18;
    if (t==8){                                             // nuggets: bright little facets that catch the lamp
      float e2, id2; vec3 f2 = facet(p*2.1+uSeed*3., 1.5, e2, id2);
      if (id2>.3){
        if (e2>.07){ alb = base*(.8+.6*fract(id2*9.)); h.yz = f2.yz; h.x += .3; spec = 2.6; em = .32; if (fract(id2*57.+floor(uTime*3.)*.37)>.95) em = .9; }
        else alb *= .55;
      }
    }
  } else if (t==7){
    vec3 a = vnd(p*.5+8.), b = vnd(p*3.+4.);
    float fy = fract(p.y/2.), gv = smoothstep(.07,0.,min(fy,1.-fy)*2.);
    alb = base*(.82+.22*a.x)*(.95+.1*b.x)*(1.-.3*gv)*(1.-.2*smoothstep(.55,.9,vn(vec2(p.x*2.,p.y*.22))));
    h = vec3(b.x*.04, b.yz*.12); spec = .1;
  } else if (t==6){
    float row = floor(p.y), xo = mod(row,2.)*1.5, u = fract((p.x+xo)/3.), v = fract(p.y), bi = floor((p.x+xo)/3.);
    float a = 2.*u-1., b = 2.*v-1., fu = 1.-a*a*a*a, fv = 1.-b*b*b*b;
    h = vec3(fu*fv*.5, vec2(-a*a*a*fv*1.33, -b*b*b*fu*4.));
    alb = base*(.8+.34*h21(vec2(bi,row)))*(.62+.38*fu*fv)*(.94+.06*sin(p.x*25.)*sin(p.y*25.));
  }
  return h;
}
// what the last war left in the clay: a bone, a helmet, a rusted tin
bool junk(vec2 tx, out vec3 c){
  vec2 big = floor(tx/20.), l = mod(tx,20.);
  float hm = h21(big+uSeed); c = vec3(0.);
  if (hm<=.955) return false;
  if (hm>.985) { if ((l.y==9. && l.x>=6. && l.x<=12.) || ((l.x==5.||l.x==13.) && (l.y==8.||l.y==10.))) { c = vec3(.74,.7,.58); return true; } }
  else if (hm>.97) { if ((l.y==8. && l.x>=8. && l.x<=11.) || (l.y==9. && l.x>=7. && l.x<=12.)) { c = vec3(.27,.3,.22)*(l.y==8. ? 1.3 : 1.); return true; } if (l.y==10. && l.x>=6. && l.x<=13.) { c = vec3(.17,.19,.14); return true; } }
  else if (l.x>=8. && l.x<=10. && l.y>=7. && l.y<=11.) { c = (l.y==7.||l.y==11.) ? vec3(.3,.3,.32) : vec3(.42,.2,.11); return true; }
  return false;
}

void main(){
  vec2 wp = vW;
  vec2 k = (wp - uC.xy)/uC.z;                 // how far the ray slides sideways and down per cell of depth
  vec2 cell = floor(wp);
  vec4 d = cellAt(cell);
  float T = uT, TP = uT*.55, TL = uT*.3;      // back wall, the face of the timber bracing, the ladder
  float tHit = 0., wLen = 0., fLen = 0., gLen = 0., airLen = 0., wSurf = -1.;
  int kind = 0, axis = 1;
  vec2 dir = vec2(0.,1.), oc = cell;
  vec4 hd = d;
  bool frontWater = false;
  if (isOpen(d)){
    vec2 ks = vec2(abs(k.x)<1e-5 ? 1e-5 : k.x, abs(k.y)<1e-5 ? 1e-5 : k.y);
    vec2 sg = sign(ks), tD = abs(1./ks), tM = (cell + max(sg,0.) - wp)/ks;
    float t = 0.;
    int ct = tOf(d), cf = fOf(d);
    frontWater = ct==4;
    kind = 3; tHit = T;
    for (int i=0;i<14;i++){
      float tn = min(min(tM.x,tM.y),T);
      if ((cf&4)!=0 && t < TP && tn >= TP){ kind = 4; tHit = TP; break; }
      if ((cf&24)!=0 && t < TL && tn >= TL){
        vec2 ltf = floor(fract(wp + k*TL)*4.); int lad = (cf>>3)&3;
        if ((lad==1 && (ltf.x==1.||ltf.x==2.)) || (lad==2 && (ltf.y==1.||ltf.y==2.))) { kind = 6; tHit = TL; break; }
      }
      float seg = tn - t;
      if (ct==4) wLen += seg; else if (ct==10) fLen += seg; else if (ct==23) gLen += seg; else airLen += seg;
      if (tn >= T) break;
      t = tn;
      if (tM.x < tM.y){ cell.x += sg.x; tM.x += tD.x; axis = 0; dir = vec2(sg.x,0.); }
      else { cell.y += sg.y; tM.y += tD.y; axis = 1; dir = vec2(0.,sg.y); }
      vec4 nd = cellAt(cell);
      if (!isOpen(nd)){ kind = axis==1 ? 1 : 2; tHit = t; hd = nd; break; }
      int nt = tOf(nd), nf = fOf(nd);
      if ((nf&4)!=0 && t >= TP){ kind = 5; tHit = t; hd = nd; break; }
      if (nt==4 && ct!=4 && axis==1 && sg.y>0. && wSurf<0.) wSurf = t;
      ct = nt; cf = nf; d = nd; oc = cell;
    }
  }
  vec2 q = wp + k*tHit;
  vec3 alb = vec3(0.), veinC = vec3(0.); float em = 0., a = 1., dirF = 1., ambK = 1., ambF = 1., specK = 0., specA = 0., specL = 0.;
  vec2 lp = q;
  float depthK = clamp((q.y-SKY)/300.,0.,1.);
  if (kind==0){
    // ---- the cut face of the earth
    int t = tOf(d), fl = fOf(d);
    vec2 tx = floor(wp*4.), tf = floor(fract(wp)*4.);
    float shade = fract(d.g*255./8.)*8./7.;
    vec4 dU = cellAt(cell+vec2(0.,-1.)), dD = cellAt(cell+vec2(0.,1.)), dL = cellAt(cell+vec2(-1.,0.)), dR = cellAt(cell+vec2(1.,0.));
    bool sU = !isOpen(dU), sD = !isOpen(dD), sL = !isOpen(dL), sR = !isOpen(dR);
    if (uDetail>.5 && uSculpt>.5){
      // one texel density for everything: the relief is worked out per texel, so earth stays chunky like the things built in it
      vec2 ws = (tx+.5)*.25;
      // seams between kinds of earth wander instead of following the grid
      vec2 pw = ws;
      int tw = t; float shw = shade;
      if (natural(t)){
        vec2 pv = ws + (vec2(vn(ws*1.15+5.), vn(ws*1.15+31.))-.5)*.95;
        vec4 dw = cellAt(floor(pv));
        if (!isOpen(dw) && natural(tOf(dw))){ tw = tOf(dw); shw = fract(dw.g*255./8.)*8./7.; pw = pv; }
      }
      // how far the face stands out here, blended between cells so edges are bevelled, and its slope
      vec2 pb = pw-.5, ib = floor(pb), tb = clamp((fract(pb)-.18)/.64, 0., 1.);
      vec2 sb = tb*tb*(3.-2.*tb), dsb = 6.*tb*(1.-tb)/.64;
      float pa = prd(cellAt(ib)), pr = prd(cellAt(ib+vec2(1.,0.))), pc = prd(cellAt(ib+vec2(0.,1.))), pd = prd(cellAt(ib+vec2(1.,1.)));
      float P = mix(mix(pa,pr,sb.x), mix(pc,pd,sb.x), sb.y);
      vec2 gP = vec2(mix(pr-pa, pd-pc, sb.y)*dsb.x, mix(pc-pa, pd-pr, sb.x)*dsb.y);
      vec3 rl = vec3(0.);
      if (sculpted(tw)) rl = faceMat(tw, pw, shw, alb, specK, em);
      else alb = matCol(t, tx, tf, cell, shade, tOf(dU), tOf(dD), tOf(dL), tOf(dR), sU, em);
      vec3 jc; if (tw==1 && junk(tx, jc)) { alb = jc; specK = .2; rl = vec3(.4,0.,0.); }
      vec2 gr = rl.yz + gP*.6;
      vec3 nrm = normalize(vec3(-gr, 1.));
      // lit from the top left, as a model on a table would be; lamps rake across it from wherever they hang
      vec3 Lk = normalize(vec3(-.5,-.68,.6));
      vec2 ld = uGrad>.5 ? Ldir(ws) : vec2(0.);
      vec3 ll = normalize(vec3(ld*1.4, .6));
      ambF = .32 + .76*max(dot(nrm,Lk),0.)/.6;
      dirF = max(dot(nrm,ll),0.)*1.55;
      specA = pow(max(dot(nrm, normalize(Lk+vec3(0.,0.,1.))),0.), 26.)*specK;
      specL = pow(max(dot(nrm, normalize(ll+vec3(0.,0.,1.))),0.), 26.)*specK;
      // what stands proud throws a shadow down and to the right
      float ps = prd(cellAt(floor(pw+vec2(-.55,-.75))));
      float shd = clamp((ps-P)*.3, 0., .55);
      ambF *= 1.-shd; dirF *= 1.-shd*.5;
      alb *= .84+.3*vn(ws*.07+uSeed);           // damp and dry patches
      // the earth keeps quiet: umber and slate, darker with depth. Colour is for lamps, fire, gold and the enemy
      if (natural(tw) && em<.2){ alb = mix(vec3(lum(alb)), alb, .5)*vec3(.93,.86,.78)*mix(1.,.72,depthK); }
      // gas sealed in the rock stains what is next to it
      if (tOf(dU)==23||tOf(dD)==23||tOf(dL)==23||tOf(dR)==23){ float gp = .5+.5*sin(uTime*2.2+ws.x+ws.y); alb = mix(alb, vec3(.5,.56,.1), .45); em = max(em, .1+.14*gp); }
      // wet near water: darker, and it shines
      if ((isOpen(dU)&&tOf(dU)==4)||(isOpen(dD)&&tOf(dD)==4)||(isOpen(dL)&&tOf(dL)==4)||(isOpen(dR)&&tOf(dR)==4)){ alb *= .7; specA += .5*pow(max(dot(nrm, normalize(Lk+vec3(0.,0.,1.))),0.), 12.); specL += .6*pow(max(dot(nrm, normalize(ll+vec3(0.,0.,1.))),0.), 12.); }
      // deep down, veins of the Glow run through the rock
      float gz = clamp((wp.y-SKY-200.)/120.,0.,1.);
      if (gz>0. && natural(tw)){
        float vv = abs(vn(pw*.24+uSeed*1.3)-.5);
        float vein = smoothstep(.022,0.,vv)*smoothstep(.4,.62,vn(pw*.06+4.))*gz;
        veinC = vec3(.06,.6,.22)*vein*(.16 + 1.5*min(lum(Lat(ws)),1.2))*(.7+.3*sin(uTime*1.4+pw.x*.5+pw.y*.3));   // dim, waking where there is light and power
      }
    } else alb = matCol(t, tx, tf, cell, shade, tOf(dU), tOf(dD), tOf(dL), tOf(dR), sU, em);
    if (d.a>0. && t!=10 && h21(tx+8.8) < d.a*3.) alb *= .55;   // cracks spread as the miners dig
    if ((fl & 32) != 0){
      float hatch = step(mod(tx.x+tx.y+floor(uTime*8.), 8.), 1.5);
      alb = alb*.5 + vec3(.36,.28,.06) + hatch*vec3(.3,.24,.04); em = max(em, .14+hatch*.12);
    }
  } else if (kind==1 || kind==2 || kind==5){
    // ---- inside a tunnel: a floor, a ceiling or a side wall of solid earth (or the top of a timber beam)
    int t = kind==5 ? 5 : tOf(hd);
    float shade = fract(hd.g*255./8.)*8./7.;
    vec2 tx = axis==1 ? floor(vec2(q.x, tHit+cell.y*.37)*4.) : floor(vec2(tHit+cell.x*.37, q.y)*4.);
    vec2 tf = vec2(1.,1.);
    if (uDetail>.5 && uSculpt>.5 && sculpted(t)){
      float sp; vec3 rl = faceMat(t, (tx+.5)*.25, shade, alb, sp, em);
      if (natural(t) && em<.2) alb = mix(vec3(lum(alb)), alb, .5)*vec3(.93,.86,.78)*mix(1.,.72,depthK);
      alb *= 1.+.35*clamp(-(rl.y+rl.z)*.5,-1.,1.);
    } else alb = matCol(t, tx, tf, cell, shade, t, t, t, t, false, em);
    if (kind==5) alb = timber(uPal[5]*.8, tx, false);
    lp = q - dir*.55;
    vec2 ld = uGrad>.5 ? Ldir(lp) : vec2(0.,-.6);
    dirF = .62 + .95*max(dot(-dir, ld), 0.);
    if (axis==1 && dir.y>0.) dirF += .12;            // floors take a little skylight and lamplight from above
    float lip = smoothstep(.45,0.,tHit);             // the front edge
    float back = smoothstep(T*.45, T, tHit);         // falls into shadow towards the back wall
    if (axis==1 && (t==1||t==15||t==2||t==9)) alb = mix(alb, vec3(lum(alb))*vec3(1.12,1.,.84), .3)*1.12;   // trodden
    alb *= (1.+.3*lip)*(1.-.4*back);
    ambK = .8;
    if ((fOf(hd) & 32) != 0 && kind!=5) { alb = alb*.6 + vec3(.26,.2,.04); em = max(em,.1); }
  } else if (kind==4 || kind==6){
    // ---- timber bracing and ladders, standing off the back wall
    vec2 tx = floor(q*4.);
    if (kind==4){
      bool vert = (fOf(cellAt(oc+vec2(0.,-1.)))&4)!=0 && (fOf(cellAt(oc+vec2(0.,1.)))&4)!=0;
      alb = timber(uPal[5]*.86, tx, vert);
      vec2 qf = fract(q);
      if (vert) alb *= .82+.3*smoothstep(0.,.5,qf.x)*smoothstep(1.,.5,qf.x); else alb *= .82+.3*smoothstep(0.,.5,qf.y)*smoothstep(1.,.5,qf.y);
    } else alb = timber(vec3(.56,.4,.23), tx, ((fOf(d)>>3)&3)==1);
    dirF = .9; ambK = .85;
  } else {
    // ---- the back wall
    int fl = fOf(d), wall = fl & 3;
    bool room = (fl & 128) != 0;
    vec2 tx = floor(q*4.);
    if (wall==0 && !room) a = 0.;
    else {
      if (room) {
        alb = vec3(.15,.107,.075)*(.82+.36*h21(tx+5.7));
        float bx = mod(tx.x, 9.);                                   // rough boards shoring the dug-out
        if (bx<1.) alb *= .55; else alb = mix(alb, timber(vec3(.27,.19,.115), tx, true), .55);
      } else alb = wallCol(wall, tx, q);
      vec2 qf = fract(q);
      bool sU = !isOpen(cellAt(oc+vec2(0.,-1.))), sD = !isOpen(cellAt(oc+vec2(0.,1.))), sL = !isOpen(cellAt(oc+vec2(-1.,0.))), sR = !isOpen(cellAt(oc+vec2(1.,0.)));
      float ao = 0.;
      if (sL) ao = max(ao, 1.-qf.x*1.1); if (sR) ao = max(ao, 1.-(1.-qf.x)*1.1);
      if (sU) ao = max(ao, 1.-qf.y*.8); if (sD) ao = max(ao, 1.-(1.-qf.y)*1.2);
      alb *= 1.-.62*ao*ao;
      // the bracing throws a shadow on the wall behind it
      if ((fOf(cellAt(floor(q - vec2(.5,.9))))&4)!=0) alb *= .72;
      dirF = .82; ambK = .7;
    }
  }
  // ---- light
  vec3 L = Lat(lp); L /= 1.+lum(L)*.3;
  vec3 amb = vec3(.95,.95,1.)*mix(.6,.4,depthK)*ambK;
  float glow = clamp((q.y-SKY-60.)/260.,0.,1.);
  vec3 col = alb*(amb*ambF + L*1.3*dirF) + L*alb*.25 + (amb*specA*.8 + L*specL*1.7)*mix(vec3(1.), alb*3., .6);
  col += vec3(.006,.03,.008)*glow*(.7+.5*sin(q.x*.3+q.y*.2+uTime*1.8)) + veinC;
  col = mix(col, alb*(1.+em*1.6), clamp(em,0.,1.));
  col *= a;
  if (kind!=0){
    // ---- what the ray passed through on the way: dusty air, the Glow, water, fire
    vec3 Lm = Lat(wp + k*tHit*.5);
    float dust = .6+.8*vn(wp*.35 + vec2(uTime*.05, -uTime*.03));
    float shaft = .55+.9*smoothstep(.35,.75, vn(vec2(wp.x*.9 - wp.y*.35, uTime*.08)));
    col += Lm*vec3(1.,.92,.8)*airLen*.034*dust*shaft*step(SKY-6., wp.y);
    // light off water plays on the walls above it
    vec2 cq = floor(q);
    float nearW = 0.;
    for (int j=1;j<=3;j++){ vec4 dn = cellAt(cq+vec2(0.,float(j))); if (tOf(dn)==4){ nearW = 1.-float(j-1)*.3; break; } if (!isOpen(dn)) break; }
    if (nearW>0. && wLen<=0.){
      float c1 = vn(q*1.7+vec2(uTime*.6, -uTime*.4)), c2 = vn(q*1.7+vec2(-uTime*.5, uTime*.55)+7.);
      col += alb*(vec3(.25,.5,.6)*amb + Lm*vec3(.5,.7,.8))*smoothstep(.12,0.,abs(c1-c2))*nearW*1.4;
    }
    float mist = fbm(vec2(wp.x*.09 + uTime*.04, wp.y*.13 - uTime*.025));
    col += vec3(.01,.07,.02)*glow*glow*min(airLen,4.5)*(.04+.75*smoothstep(.5,.85,mist));
    if (wLen>0.){
      float wa = 1.-exp(-wLen*.4);
      float n = vn(vec2(wp.x*1.2+uTime*.7, wp.y*2.-uTime*.5));
      float caus = smoothstep(.1,0., abs(vn(wp*1.3+vec2(uTime*.5,-uTime*.3)) - vn(wp*1.3+vec2(-uTime*.4,uTime*.45)+7.)))*.8;
      vec3 wc = vec3(.035,.11,.15)*(.6+.3*n+.7*caus)*(amb*1.5 + Lm*1.3);
      col = col*mix(vec3(1.), vec3(.36,.62,.7), wa)*(1.-wa*.5) + wc*wa*.8;
      a = a + (1.-a)*wa;
      if (wSurf>=0.){
        // looking down on the surface: ripples that catch the lamps
        vec2 ps = wp + k*wSurf;
        float rp = vn(vec2(ps.x*1.6+uTime*.9, wSurf*3.+uTime*.6)) + .5*vn(vec2(ps.x*4.-uTime*1.3, wSurf*7.));
        float sheen = smoothstep(.85,1.25,rp);
        col += (vec3(.12,.2,.24)*amb + Lat(ps-vec2(0.,.6))*vec3(.6,.62,.6)*.8)*(.4+sheen*2.2);
        col += vec3(.2,.3,.34)*smoothstep(.12,0.,abs(wSurf-.06))*.6;
        a = max(a, .75);
      }
      if (frontWater){
        float top = isOpen(cellAt(floor(wp)+vec2(0.,-1.))) && tOf(cellAt(floor(wp)+vec2(0.,-1.)))!=4 ? smoothstep(.22,0.,fract(wp.y)) : 0.;
        col += vec3(.42,.56,.58)*top*(.65+.35*sin(wp.x*3.+uTime*3.)) + step(.985, h21(floor(wp*4.)+floor(uTime*5.)))*.1;
        a = max(a, .8);
      }
    }
    if (gLen>0.){
      // gas: sickly, bright, rolling along the floor. Nothing else underground is this colour
      float ga = 1.-exp(-gLen*1.3);
      float g1 = vn(vec2(wp.x*.8+uTime*.5, wp.y*1.1-uTime*.18)), g2 = vn(vec2(wp.x*2.3-uTime*.7, wp.y*2.6+uTime*.3));
      float body = .55+.55*g1+.3*g2;
      vec4 gh = cellAt(floor(wp)), gu = cellAt(floor(wp)+vec2(0.,-1.));
      float edge = (tOf(gh)==23 && tOf(gu)!=23 && isOpen(gu)) ? smoothstep(.35,0.,fract(wp.y)+.12*sin(wp.x*4.+uTime*2.5)) : 0.;
      vec3 gc = vec3(.62,.8,.1)*body*(.5 + amb*.9 + Lm*.8) + vec3(.9,1.,.35)*edge*.6;
      col = mix(col, gc, ga*.86);
      a = a + (1.-a)*ga*.9;
    }
    if (fLen>0.){
      float fa = 1.-exp(-fLen*1.4);
      float n = vn(vec2(wp.x*1.6, wp.y*1.6+uTime*9.)) *.6 + .4*vn(vec2(wp.x*4., wp.y*3.+uTime*14.));
      vec3 fc = mix(vec3(1.4,.36,.04), vec3(2.2,1.5,.5), smoothstep(.3,.8,n));
      fa *= .55+.6*n;
      col = col*(1.-fa) + fc*fa; a = a + (1.-a)*fa;
    }
  }
  if (a < .012) discard;
  float zv = -(uC.z + tHit);
  float A = -(uNF.y+uNF.x)/(uNF.y-uNF.x), B = -2.*uNF.y*uNF.x/(uNF.y-uNF.x);
  gl_FragDepth = ((A*zv + B)/(-zv))*.5+.5;
  gl_FragColor = vec4(col, a);
}`;

  // ---------- boxes: everything built or alive. x right, y down, z into the earth; lit from the light map by face direction
  const VS_BOX = `
attribute vec3 iPos, iSize;
attribute vec4 iCol;
attribute vec2 iRot;
uniform vec3 uHaze;
uniform float uGrad;
varying vec3 vCol;
${LIGHT}
void main(){
  vec3 p = position*iSize, n = normal;
  float c = cos(iRot.x), s = sin(-iRot.x);
  p.xy = vec2(c*p.x - s*p.y, s*p.x + c*p.y);
  n.xy = vec2(c*n.x - s*n.y, s*n.x + c*n.y);
  vec3 wpos = vec3(iPos.x + p.x, -iPos.y + p.y, -iPos.z + p.z);
  bool field = iRot.y > .5;                      // battlefield dressing: lit by the open sky, wherever it stands
  vec2 lp = field ? vec2(iPos.x, 3.) : iPos.xy;
  vec3 L = Lat(lp); L /= 1.+lum(L)*.3;
  vec2 ld = uGrad>.5 && !field ? Ldir(lp) : vec2(0.,-.6);
  float ndl = max(dot(vec2(n.x,-n.y), ld), 0.), up = max(n.y,0.), front = max(n.z,0.), dn = max(-n.y,0.);
  float depthK = clamp((lp.y-44.)/300.,0.,1.);
  vec3 amb = vec3(.95,.95,1.)*mix(.6,.4,depthK);
  vec3 lit = amb*(.62+.3*up+.2*front-.25*dn) + L*(.5+.95*ndl+.42*front+.1*up);
  if (field) lit = amb*(.4+.5*up) + L*(.25+1.1*up+.12*front);
  vec3 col = iCol.rgb*lit;
  float em = iCol.a;
  col = mix(col, iCol.rgb*(1.+em), clamp(em,0.,1.));
  float glow = clamp((lp.y-104.)/260.,0.,1.);
  col += vec3(.01,.05,.012)*glow;
  float fog = smoothstep(7., 120., iPos.z);                  // the battlefield fades into the smoke
  col = mix(col, uHaze, fog*.85);
  vCol = col;
  gl_Position = projectionMatrix * viewMatrix * vec4(wpos, 1.);
}`;
  const FS_BOX = `
precision highp float;
varying vec3 vCol;
void main(){ gl_FragColor = vec4(vCol, 1.); }`;

  // ---------- billboards: smoke, fire, glows, sparks, rain. Colour is premultiplied, so alpha 0 = pure light
  const VS_SPR = `
attribute vec3 iPos;
attribute vec3 iSz;   // width, height, rotation
attribute vec4 iCol;
attribute vec2 iK;    // kind, seed
varying vec2 vUv;
varying vec4 vCol;
varying vec2 vK;
${LIGHT}
void main(){
  vec2 p = position.xy*iSz.xy;
  float c = cos(iSz.z), s = sin(-iSz.z);
  p = vec2(c*p.x - s*p.y, s*p.x + c*p.y);
  vUv = position.xy*2.;
  vK = iK;
  vCol = iCol;
  if (iK.x > .5 && iK.x < 1.5){               // smoke and dust take the light around them
    float depthK = clamp((iPos.y-44.)/300.,0.,1.);
    vCol.rgb *= vec3(.95,.95,1.)*mix(.6,.4,depthK) + Lat(iPos.xy)*1.1;
  }
  gl_Position = projectionMatrix * viewMatrix * vec4(iPos.x + p.x, -iPos.y + p.y, -iPos.z, 1.);
}`;
  const FS_SPR = `
precision highp float;
varying vec2 vUv; varying vec4 vCol; varying vec2 vK;
${NOISE}
void main(){
  float r = length(vUv), al;
  if (vK.x < .5) al = exp(-r*r*4.5) - .011;                                       // 0 soft glow
  else if (vK.x < 1.5) {                                                           // 1 smoke puff
    float n = vn(vUv*1.7 + vK.y*37.) *.65 + .35*vn(vUv*4.1 + vK.y*11.);
    al = smoothstep(1., .25, r + (n-.5)*.95);
  }
  else if (vK.x < 2.5) al = smoothstep(1.,.5,abs(vUv.y))*smoothstep(1.,.7,abs(vUv.x));   // 2 streak
  else if (vK.x < 3.5) al = smoothstep(.16,0.,abs(r-.8))*smoothstep(1.,.9,r);             // 3 ring
  else if (vK.x < 4.5) {                                                           // 4 star: a flare with rays
    al = exp(-r*r*7.) + .5*exp(-abs(vUv.x)*14.)*exp(-abs(vUv.y)*2.2) + .5*exp(-abs(vUv.y)*14.)*exp(-abs(vUv.x)*2.2) - .012;
  }
  else al = step(r, 1.);                                                           // 5 hard dot
  if (al <= 0.) discard;
  gl_FragColor = vec4(vCol.rgb*al, vCol.a*al);
}`;

  // ---------- the sky: dusk over the lines, smoke, guns on the horizon, searchlights, flares
  const VS_FS = `void main(){ gl_Position = vec4(position.xy, 1., 1.); }`;
  const FS_SKY = `
precision highp float;
uniform vec2 uRes;
uniform vec4 uView;     // x: horizon (fraction of the screen from the top), y: cells per screen height, z: camera x, w: cells per screen width
uniform float uTime, uRain, uSkyFlash, uFlat, uSeed, uPush;
uniform vec4 uFlare[4]; // screen x, y (0..1 from the top), brightness
${NOISE}
void main(){
  vec2 uv = gl_FragCoord.xy/uRes;
  float sy = 1.-uv.y;
  float hz = (uView.x - sy)*uView.y;              // cells above the horizon
  float x = uv.x*uView.w + uView.z*.25;
  float t = clamp(1.-hz/95., 0., 1.);
  vec3 c = mix(vec3(.022,.028,.062), vec3(.16,.085,.105), smoothstep(0.,.7,t));
  c = mix(c, vec3(.78,.3,.09), pow(t,4.5)*.95);
  c = mix(c, vec3(1.25,.62,.2), pow(t,14.));
  // a low sun, blood red through the smoke
  vec2 sp = vec2(x - (uView.w*.62 + uView.z*.25), hz - 13.);
  float sd = length(sp);
  c += vec3(1.5,.42,.1)*smoothstep(7.5,6.8,sd)*.9 + vec3(.9,.3,.08)*exp(-sd*.07)*.5;
  float st = h21(floor(vec2(x,hz)*1.3)+uSeed);
  if (st>.994 && t<.7) c += vec3(.5,.5,.6)*(.5+.5*sin(uTime*2.+st*90.))*(1.-t);
  // smoke and cloud in two layers, lit from below by the burning horizon
  float cl = fbm(vec2(x*.022+uTime*.012, hz*.075));
  float cm = smoothstep(.4,.74,cl);
  float cl2 = fbm(vec2(x*.05-uTime*.02+9., hz*.16+3.));
  float cm2 = smoothstep(.5,.8,cl2)*.7;
  vec3 ccol = mix(vec3(.04,.036,.052), vec3(.62,.23,.08), pow(t,2.4));
  c = mix(c, ccol, cm*.82);
  c = mix(c, ccol*.6, cm2*.6*(1.-uFlat));
  // searchlights sweeping the cloud base
  for (int k=0;k<2;k++){
    float fk = float(k);
    float ox = uView.w*(.18+.56*fk) + uView.z*.25, ang = sin(uTime*(.11+.05*fk)+fk*2.4)*.55 + (fk-.5)*.3;
    vec2 pp = vec2(x-ox, hz+2.);
    float along = pp.x*sin(ang) + pp.y*cos(ang), across = pp.x*cos(ang) - pp.y*sin(ang);
    float beam = smoothstep(1.2+along*.045, 0., abs(across))*smoothstep(0.,6.,along)*exp(-along*.018);
    c += vec3(.5,.55,.6)*beam*.16*(1.+cm*1.5)*(1.-uFlat);
  }
  float em = 0.;
  // the guns, far off: flashes along the horizon that light the cloud base
  for (int k=0;k<4;k++){
    float fk = float(k), ph = uTime*(.9+fk*.37)+fk*7.3, id = floor(ph), life = fract(ph);
    float on = step(.5, h21(vec2(id,fk+9.)));
    float fx = h21(vec2(id,fk))*220. - 14.;
    float gl = on*exp(-life*7.)*exp(-abs(x-fx)*.04)*exp(-max(0.,hz)*.075);
    c += vec3(1.5,1.,.55)*gl*(.5+cm*.8);
  }
  if (uRain>0.){
    c = mix(c, c*vec3(.45,.5,.62)+vec3(.02,.025,.04), uRain);
    float lg = step(.985, h21(vec2(floor(uTime*9.),3.)))*uRain;
    c += vec3(.8,.85,1.)*lg*(.5+cm);
  }
  for (int k=0;k<4;k++){
    if (uFlare[k].z<=0.) continue;
    vec2 dd = (vec2(uv.x, sy) - uFlare[k].xy)*vec2(uView.w, uView.y);
    c += vec3(1.,.95,.8)*uFlare[k].z*exp(-length(dd)*.1)*.8;
  }
  c += vec3(1.,.75,.5)*uSkyFlash*(.2+.5*cm);
  if (hz < 0.) c = mix(c, vec3(.05,.035,.035), smoothstep(0.,-3.,hz));
  if (uFlat>.5){
    // replay frames: a plain skyline, no depth
    float ridge = 5.+ (vn(vec2(x*.045, 2.)+uSeed)-.5)*9.;
    if (hz < ridge) c = vec3(.07,.05,.05);
  }
  // the Big Push is coming: the whole sky goes the colour of the guns
  if (uPush>.5 && uFlat<.5) c = mix(c, c*vec3(1.7,.55,.4) + vec3(.16,.01,0.)*(.6+.4*sin(uTime*5.)), .7);
  gl_FragColor = vec4(c, 1.);
}`;

  // ---------- no-man's-land: the ground running back from the cut face to the ridge
  const VS_TER = `
attribute vec3 aCol;
varying vec3 vCol; varying vec3 vP; varying vec3 vN;
void main(){ vCol = aCol; vP = position; vN = normal; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`;
  const FS_TER = `
precision highp float;
uniform vec3 uSkyL, uHaze;
uniform vec4 uPL[6];   // blasts near the surface: x, y (three space), z, power
uniform float uTime, uRain;
varying vec3 vCol; varying vec3 vP; varying vec3 vN;
${NOISE}
void main(){
  vec3 n = normalize(vN);
  vec2 tx = floor(vec2(vP.x, vP.z)*3.);
  float g = h21(tx);
  vec3 alb = vCol*(.82+.36*g);
  if (h21(floor(tx/2.)+5.)>.93) alb *= .6;
  // lit from behind by the burning horizon: far slopes catch it, near slopes fall dark
  float rim = max(dot(n, normalize(vec3(.25,.45,-.85))), 0.);
  float up = max(n.y, 0.);
  vec3 col = alb*(vec3(.5,.5,.56)*(.35+.65*up) + uSkyL*(.5+1.5*rim));
  for (int i=0;i<6;i++){
    if (uPL[i].w<=0.) continue;
    vec3 dl = uPL[i].xyz - vP; float d2 = dot(dl,dl);
    col += alb*vec3(1.6,1.05,.5)*uPL[i].w*max(dot(n, normalize(dl)),0.15)/(1.+d2*.012);
  }
  float wet = uRain*.35; col = mix(col, col*.7+uSkyL*.06, wet);
  float fog = smoothstep(6., 125., -vP.z);
  col = mix(col, uHaze, fog*.9);
  gl_FragColor = vec4(col, 1.);
}`;
  // far ridges: flat silhouettes standing in the haze
  const VS_RIDGE = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`;
  const FS_RIDGE = `
precision highp float;
uniform sampler2D uMap; uniform vec3 uCol;
varying vec2 vUv;
void main(){ float al = texture2D(uMap, vUv).a; if (al < .5) discard; gl_FragColor = vec4(uCol, 1.); }`;

  // ---------- post
  const FS_BRIGHT = `
precision highp float;
uniform sampler2D uTex; uniform vec2 uRes; uniform float uHDR;
void main(){ vec3 c = texture2D(uTex, gl_FragCoord.xy/uRes).rgb;
  float l = dot(c, vec3(.3,.59,.11));
  vec3 b = uHDR>.5 ? max(c-.92,0.)*.9 + c*smoothstep(.62,1.05,l)*.16 : c*smoothstep(.7,1.,l)*.6;
  gl_FragColor = vec4(min(b, vec3(1.6)), 1.); }`;
  const FS_BLUR = `
precision highp float;
uniform sampler2D uTex; uniform vec2 uRes, uDir;
void main(){ vec2 uv = gl_FragCoord.xy/uRes, s = uDir/uRes;
  vec3 c = texture2D(uTex, uv).rgb*.227;
  c += (texture2D(uTex, uv+s*1.385).rgb + texture2D(uTex, uv-s*1.385).rgb)*.316;
  c += (texture2D(uTex, uv+s*3.231).rgb + texture2D(uTex, uv-s*3.231).rgb)*.0703;
  gl_FragColor = vec4(c,1.); }`;
  const FS_POST = `
precision highp float;
uniform sampler2D uScene, uB1, uB2;
uniform vec2 uRes, uShake;
uniform vec4 uWave[6];
uniform float uTime, uHurt, uGrain, uTilt, uGlow, uTop;
float h21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
void main(){
  vec2 uv0 = gl_FragCoord.xy/uRes, uv = uv0 + uShake;
  float ca = 0.;
  for (int i=0;i<6;i++){
    if (uWave[i].w<=0.) continue;
    vec2 dd = (uv0 - uWave[i].xy)*vec2(1., uRes.y/uRes.x);
    float r = length(dd), w = uWave[i].z;
    float k = uWave[i].w*exp(-pow((r-w)/(.012+w*.22),2.));
    uv -= normalize(dd+1e-5)*k*.022; ca += k;
  }
  vec3 c;
  float off = (.0007*uGrain + ca*.004 + length(uShake)*.5);
  c.r = texture2D(uScene, uv+vec2(off,0.)).r; c.g = texture2D(uScene, uv).g; c.b = texture2D(uScene, uv-vec2(off,0.)).b;
  // a little lens blur at the top and bottom of the frame: it reads as a model on a table
  float ts = smoothstep(.3,.5,abs(uv0.y-.52))*uTilt;
  if (ts>.01){
    vec2 px = ts*2.2/uRes;
    vec3 bl = texture2D(uScene, uv+px*vec2(1.,1.)).rgb + texture2D(uScene, uv+px*vec2(-1.,1.)).rgb + texture2D(uScene, uv+px*vec2(1.,-1.)).rgb + texture2D(uScene, uv+px*vec2(-1.,-1.)).rgb;
    c = mix(c, bl*.25, .7);
  }
  vec3 b = texture2D(uB1, uv).rgb*.6 + texture2D(uB2, uv).rgb*.7;
  c += b;
  // the strip under the HUD stays quiet so the chips and banner read
  float tp = uTop>0. ? smoothstep(uTop*1.25, uTop*.55, 1.-uv0.y) : 0.;
  c = mix(c, c*.5 + dot(c, vec3(.3,.59,.11))*.1, tp*.75);
  // grade: warm highlights, cool shadows, then a soft shoulder so fire burns out to white instead of clipping
  float l = dot(c, vec3(.3,.59,.11));
  c = mix(c*vec3(.95,.99,1.07), c*vec3(1.08,1.,.9), smoothstep(.04,.6,l));
  c = mix(vec3(l), c, 1.08);
  c += vec3(.0,.02,.005)*uGlow;
  vec3 hi = .68 + .32*(1.-exp(-(c-.68)/.32));
  c = mix(c, hi, step(.68, c));
  vec2 v = uv0-.5;
  c *= 1.-dot(v,v)*.62;
  c += vec3(.5,.02,.0)*uHurt*dot(v,v)*1.6;
  c += (h21(gl_FragCoord.xy+fract(uTime)*91.)-.5)*.035*uGrain;
  gl_FragColor = vec4(max(c,0.),1.);
}`;

  // ---------- textures, materials, meshes
  const data = new Uint8Array(W * H * 4),
    lightPx = new Uint8Array(W * H * 4),
    LR = new Float32Array(W * H),
    LG = new Float32Array(W * H),
    LB = new Float32Array(W * H),
    AT = new Float32Array(NT),
    OPEN = new Uint8Array(NT);
  lightPx.fill(255);
  const tData = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  const tLight = new THREE.DataTexture(lightPx, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tLight.magFilter = tLight.minFilter = THREE.LinearFilter;
  const palU = new Float32Array(72),
    varU = new Float32Array(24);
  for (let t = 0; t < NT; t++) {
    const c = PAL[t] || [0, 0, 0, 0];
    palU[t * 3] = c[0] / 255;
    palU[t * 3 + 1] = c[1] / 255;
    palU[t * 3 + 2] = c[2] / 255;
    varU[t] = c[3] / 255;
    AT[t] = SOLID[t] ? 0.6 : 0.885;
  }
  // what a ray passes through: air, water, fire, and the cells machines stand in (those are drawn as models)
  for (const t of [E, WATER, FIRE, GAS, HQ, PUMP, MG, LAMP, DRILL, ROOM]) OPEN[t] = 1;
  AT[WATER] = 0.82;
  AT[HQ] = AT[ROOM] = AT[LAMP] = AT[PUMP] = AT[MG] = AT[DRILL] = 0.885;
  AT[TIMBER] = 0.72;
  AT[BED] = 0.3;
  AT[CONC] = AT[DOOR] = 0.5;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.matrixAutoUpdate = true;
  const flatCam = new THREE.Camera();
  const U = v => ({ value: v });
  const haze = new THREE.Vector3(0.2, 0.1, 0.08),
    skyL = new THREE.Vector3(0.74, 0.5, 0.42),
    camC = new THREE.Vector3(),
    nf = new THREE.Vector2(),
    gradU = U(1);
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const fsMat = (fs, uniforms) => new THREE.ShaderMaterial({ vertexShader: VS_FS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false });
  const add = (mesh, order) => {
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = order;
    scene.add(mesh);
    return mesh;
  };

  // sky
  const skyU = { uRes: U(new THREE.Vector2()), uView: U(new THREE.Vector4()), uTime: U(0), uRain: U(0), uSkyFlash: U(0), uPush: U(0), uFlat: U(0), uSeed: U(0), uFlare: U(new Float32Array(16)) };
  add(new THREE.Mesh(tri, fsMat(FS_SKY, skyU)), -10);

  // slab
  const slabU = {
    uData: U(tData),
    uLight: U(tLight),
    uRect: U(new THREE.Vector4()),
    uC: U(camC),
    uNF: U(nf),
    uT: U(DEPTH),
    uSculpt: U(1),
    uTime: U(0),
    uSeed: U(0),
    uDetail: U(1),
    uGrad: gradU,
    uPal: U(palU),
    uVar: U(varU),
  };
  const slabGeo = new THREE.BufferGeometry();
  slabGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3));
  slabGeo.setIndex([0, 2, 1, 1, 2, 3]);
  const premult = { transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
  add(new THREE.Mesh(slabGeo, new THREE.ShaderMaterial({ vertexShader: VS_SLAB, fragmentShader: FS_SLAB, uniforms: slabU, side: THREE.DoubleSide, ...premult })), 1);

  // instanced batches
  function batch(base, max, stride, attrs, mat, order, dynamic) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setIndex(base.index);
    geo.setAttribute('position', base.attributes.position);
    if (base.attributes.normal) geo.setAttribute('normal', base.attributes.normal);
    const arr = new Float32Array(max * stride),
      ib = new THREE.InstancedInterleavedBuffer(arr, stride);
    if (dynamic) ib.setUsage(THREE.DynamicDrawUsage);
    let o = 0;
    for (const [name, size] of attrs) {
      geo.setAttribute(name, new THREE.InterleavedBufferAttribute(ib, size, o));
      o += size;
    }
    geo.instanceCount = 0;
    const mesh = add(new THREE.Mesh(geo, mat), order);
    return {
      arr,
      n: 0,
      max,
      stride,
      mesh,
      flush() {
        geo.instanceCount = this.n;
        mesh.visible = this.n > 0;
        if (ib.clearUpdateRanges) {
          ib.clearUpdateRanges();
          ib.addUpdateRange(0, this.n * stride);
        } else ib.updateRange = { offset: 0, count: this.n * stride };
        ib.needsUpdate = true;
      },
    };
  }
  const boxU = { uLight: U(tLight), uHaze: U(haze), uGrad: gradU };
  const boxMat = new THREE.ShaderMaterial({ vertexShader: VS_BOX, fragmentShader: FS_BOX, uniforms: boxU });
  const BOXATTR = [
    ['iPos', 3],
    ['iSize', 3],
    ['iCol', 4],
    ['iRot', 2],
  ];
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const dyn = batch(cube, 9000, 12, BOXATTR, boxMat, 0, true), // rebuilt every frame
    stat = batch(cube, 5000, 12, BOXATTR, boxMat, 0, false); // the battlefield's dressing, built once per map
  const quad = new THREE.PlaneGeometry(1, 1);
  const sprMat = new THREE.ShaderMaterial({ vertexShader: VS_SPR, fragmentShader: FS_SPR, uniforms: { uLight: U(tLight) }, depthWrite: false, ...premult });
  const spr = batch(
    quad,
    5000,
    12,
    [
      ['iPos', 3],
      ['iSz', 3],
      ['iCol', 4],
      ['iK', 2],
    ],
    sprMat,
    2,
    true
  );
  function putBox(b, x, y, z, w, h, d, col, em, rot, fixed) {
    if (b.n >= b.max) return;
    const a = b.arr,
      o = b.n++ * 12;
    a[o] = x + w / 2;
    a[o + 1] = y + h / 2;
    a[o + 2] = z + d / 2;
    a[o + 3] = w;
    a[o + 4] = h;
    a[o + 5] = d;
    a[o + 6] = ((col >> 16) & 255) / 255;
    a[o + 7] = ((col >> 8) & 255) / 255;
    a[o + 8] = (col & 255) / 255;
    a[o + 9] = em || 0;
    a[o + 10] = rot || 0;
    a[o + 11] = fixed;
  }
  // a box by its top-left-front corner and size, in cells: x right, y down, z into the earth. col is 0xRRGGBB, em makes it glow
  G.box = (x, y, z, w, h, d, col, em, rot) => putBox(dyn, x, y, z, w, h, d, col, em, rot, 0);
  G.sbox = (x, y, z, w, h, d, col, em, rot) => putBox(stat, x, y, z, w, h, d, col, em, rot, 1);
  // a billboard centred on x,y,z. kind: 0 glow, 1 smoke (lit), 2 streak, 3 ring, 4 star, 5 dot. r,g,b are premultiplied; a = 0 adds light
  G.spr = (kind, x, y, z, w, h, r, gg, b, al, rot, sd) => {
    if (spr.n >= spr.max) return;
    const a = spr.arr,
      o = spr.n++ * 12;
    a[o] = x;
    a[o + 1] = y;
    a[o + 2] = z;
    a[o + 3] = w;
    a[o + 4] = h;
    a[o + 5] = rot || 0;
    a[o + 6] = r;
    a[o + 7] = gg;
    a[o + 8] = b;
    a[o + 9] = al;
    a[o + 10] = kind;
    a[o + 11] = sd || 0;
  };

  // terrain and ridges (rebuilt per map by models3d.js)
  const terU = { uSkyL: U(skyL), uHaze: U(haze), uPL: U(new Float32Array(24)), uTime: U(0), uRain: U(0) };
  const terMat = new THREE.ShaderMaterial({ vertexShader: VS_TER, fragmentShader: FS_TER, uniforms: terU });
  let terrain = null;
  const ridges = [];
  let fieldSeed = null;
  G.setTerrain = geo => {
    if (terrain) {
      scene.remove(terrain);
      terrain.geometry.dispose();
    }
    terrain = add(new THREE.Mesh(geo, terMat), 0);
  };
  G.addRidge = (canvas, x0, x1, yTop, yBot, z, col) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([x0, -yTop, -z, x1, -yTop, -z, x0, -yBot, -z, x1, -yBot, -z]), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 1, 1, 1, 0, 0, 1, 0]), 2));
    geo.setIndex([0, 2, 1, 1, 2, 3]);
    const m = add(new THREE.Mesh(geo, new THREE.ShaderMaterial({ vertexShader: VS_RIDGE, fragmentShader: FS_RIDGE, uniforms: { uMap: U(tex), uCol: U(new THREE.Vector3(...col)) }, side: THREE.DoubleSide })), -5);
    m.userData = { col, tex };
    ridges.push(m);
  };
  function clearField() {
    for (const m of ridges) {
      scene.remove(m);
      m.geometry.dispose();
      m.userData.tex.dispose();
      m.material.dispose();
    }
    ridges.length = 0;
    stat.n = 0;
  }

  // post chain
  let rts = null;
  const brightU = { uTex: U(null), uRes: U(new THREE.Vector2()), uHDR: U(HDR ? 1 : 0) },
    blurU = { uTex: U(null), uRes: U(new THREE.Vector2()), uDir: U(new THREE.Vector2()) },
    postU = {
      uScene: U(null),
      uB1: U(null),
      uB2: U(null),
      uRes: U(new THREE.Vector2()),
      uShake: U(new THREE.Vector2()),
      uWave: U(new Float32Array(24)),
      uTime: U(0),
      uHurt: U(0),
      uGrain: U(1),
      uTilt: U(1),
      uGlow: U(0),
      uTop: U(0),
    };
  const mBright = new THREE.Mesh(tri, fsMat(FS_BRIGHT, brightU)),
    mBlur = new THREE.Mesh(tri, fsMat(FS_BLUR, blurU)),
    mPost = new THREE.Mesh(tri, fsMat(FS_POST, postU));
  mBright.frustumCulled = mBlur.frustumCulled = mPost.frustumCulled = false;
  function target(w, h, depth) {
    return new THREE.WebGLRenderTarget(w, h, { type: RTT, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: !!depth, stencilBuffer: false, generateMipmaps: false });
  }
  function sizeTargets() {
    const rs = (dpr > 2 ? 2 / dpr : 1) * G.q,
      sw = Math.max(2, Math.round(cv.width * rs)),
      shh = Math.max(2, Math.round(cv.height * rs));
    if (glcv.width !== cv.width || glcv.height !== cv.height) renderer.setSize(cv.width, cv.height, false);
    if (!rts || rts.scene.width !== sw || rts.scene.height !== shh) {
      if (rts) for (const k in rts) rts[k].dispose();
      const w4 = Math.max(2, sw >> 2),
        h4 = Math.max(2, shh >> 2),
        w8 = Math.max(2, sw >> 3),
        h8 = Math.max(2, shh >> 3);
      rts = { scene: target(sw, shh, true), a1: target(w4, h4), a2: target(w4, h4), b1: target(w8, h8), b2: target(w8, h8) };
    }
  }
  function pass(mesh, rt, resU) {
    renderer.setRenderTarget(rt);
    if (resU) resU.value.set(rt ? rt.width : glcv.width, rt ? rt.height : glcv.height);
    renderer.render(mesh, flatCam);
  }

  glcv.addEventListener('webglcontextlost', () => {
    G.ok = false;
    G.lost = true;
    glcv.hidden = true;
  });
  glcv.addEventListener('webglcontextrestored', () => {
    rts = null;
    G.ok = true;
    G.lost = false;
    glcv.hidden = false;
  });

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
  G.seedLight = (x, y, r, gg, b) => seedLight(x, y, r, gg, b, ln0, ln1);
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
  let skyFlash = 0,
    ln0 = 0,
    ln1 = 0;
  const lamps = [];
  G.lamps = lamps; // x,y pairs of the lamp cells in view, for models3d to hang lanterns on
  function computeLight(n0, n1) {
    ln0 = n0;
    ln1 = n1;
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
    skyL.set(sr, sg, sb);
    let fires = 0;
    lamps.length = 0;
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
          const k = 1.3 + 0.5 * Math.sin(tick * 0.04 + x);
          LR[i] = k * 0.55;
          LG[i] = k;
          LB[i] = k * 0.85;
        } else if (t === LAMP) {
          LR[i] = 2.2;
          LG[i] = 1.55;
          LB[i] = 0.8;
          lamps.push(x, y);
        } else if (t === FIRE && ((x + y) & 1) === 0 && fires < 400) {
          fires++;
          const k = 1.2 + rand() * 0.6;
          LR[i] = k * 1.35;
          LG[i] = k * 0.62;
          LB[i] = k * 0.16;
        }
      }
    }
    for (const gn of gens) {
      const k = gn.oc ? 2.8 + rand() * 0.9 : 1.8;
      seedLight(gn.x + gn.w / 2, gn.y + 2, k, k * (gn.oc ? 0.9 : 0.78), k * (gn.oc ? 0.85 : 0.42), n0, n1);
    }
    for (const r of rooms) {
      const h = r.kind === 'hospital';
      seedLight(r.x + r.w / 2, r.y + 1, h ? 1.6 : 1.7, h ? 1.55 : 1.25, h ? 1.4 : 0.65, n0, n1);
    }
    for (const f of flashes) {
      const k = Math.min(9, (f.r / 5) * (f.life / f.max) * 2.2);
      for (let a = 0; a < 4; a++)
        if (f.cold) seedLight(f.x + (a & 1 ? 1 : -1), f.y + (a & 2 ? 1 : -1), k * 0.45, k, k * 0.8, n0, n1);
        else seedLight(f.x + (a & 1 ? 1 : -1), f.y + (a & 2 ? 1 : -1), k, k * 0.72, k * 0.38, n0, n1);
    }
    for (const f of flares) seedLight(f.x, f.y, 3.2, 3, 2.5, n0, n1);
    for (const b of batteries) if (!b.done) seedLight(b.x + b.w / 2, b.y - b.h + 2, b.fuse || b.alert ? 1.9 : 1.0, 0.42, 0.3, n0, n1); // a dull red lamp: enough to see the gun crew by, not a flat wash
    for (const m of mgs) if (m.flash) seedLight(m.x + 2.5, m.y - 1, 2.4, 1.8, 0.9, n0, n1);
    for (const d of diggers) if (!d.down) seedLight(d.fx + 0.5 + d.dir, d.fy - 3, 1.15, 0.98, 0.64, n0, n1);
    for (const m of medics) seedLight(m.fx + 0.5, m.fy - 3, 0.85, 0.85, 0.75, n0, n1);
    for (const d of drills) seedLight(d.x + DRILL_W / 2, d.y - 2, 1.2, 1.05, 0.75, n0, n1);
    for (const s2 of shells)
      if (isMet(s2.kind)) seedLight(s2.x, s2.y, 3.2, 1.9, 0.8, n0, n1);
      else if (s2.kind === 'driller') seedLight(s2.x, s2.y, 1.6, 1.1, 0.3, n0, n1);
    for (const sd of soldiers) if (sd.tun && sd.fuse) seedLight(sd.x, sd.y, 1.6, 0.3, 0.2, n0, n1);
    if (typeof fxLights === 'function') fxLights(G.seedLight);
    sweep(LR, n0, n1);
    sweep(LG, n0, n1);
    sweep(LB, n0, n1);
    for (let i = n0 * W, j = i * 4, e = n1 * W; i < e; i++, j += 4) {
      const r = LR[i],
        gg = LG[i],
        b = LB[i];
      lightPx[j] = r >= 4 ? 255 : Math.sqrt(r * 0.25) * 255;
      lightPx[j + 1] = gg >= 4 ? 255 : Math.sqrt(gg * 0.25) * 255;
      lightPx[j + 2] = b >= 4 ? 255 : Math.sqrt(b * 0.25) * 255;
    }
    tLight.needsUpdate = true;
  }
  function packData(n0, n1) {
    for (let i = n0 * W, j = i * 4, e = n1 * W; i < e; i++, j += 4) {
      let t = g[i],
        fl = bgc[i] & 3;
      if (t === E && secret[i]) {
        t = SOIL;
        fl = 1;
      } else if (OPEN[t]) {
        fl |= 64;
        if (prop[i]) fl |= 4;
        if (t === E || t === WATER) fl |= (ladder[i] & 3) << 3;
        if (t === HQ || t === ROOM) fl |= 128;
      }
      if (mark[i]) fl |= 32;
      data[j] = t;
      data[j + 1] = sh[i];
      data[j + 2] = fl;
      data[j + 3] = t === FIRE || !DIGT[t] ? 0 : hp[i];
    }
    tData.needsUpdate = true;
  }

  // ---------- the camera
  // The window on the dig plane is exactly the 2D camera's (cam.x, cam.y, scale); the eye sits above the top of the screen.
  const view = { x0: 0, y0: 0, w: 1, h: 1, cx: 0, cy: 0, d: CAMD };
  G.view = view;
  function setCamera(flat, sx, sy) {
    const vw = cv.width / scale,
      vh = cv.height / scale;
    const D = flat ? 2e4 : CAMD,
      cx = cam.x + vw / 2,
      cy = cam.y - (flat ? 0 : KY0 * D);
    view.x0 = cam.x + sx;
    view.y0 = cam.y + sy;
    view.w = vw;
    view.h = vh;
    view.cx = cx;
    view.cy = cy;
    view.d = D;
    const n = D - 60,
      f = D + 520,
      k = n / D;
    camera.position.set(cx, -cy, D);
    camera.updateMatrixWorld(true);
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    camera.projectionMatrix.makePerspective((view.x0 - cx) * k, (view.x0 + vw - cx) * k, (-view.y0 + cy) * k, (-(view.y0 + vh) + cy) * k, n, f);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camC.set(cx, cy, D);
    nf.set(n, f);
  }
  // where a point in the world lands on the screen, as a fraction (0..1 from the left / from the top)
  G.project = (x, y, z, out) => {
    const k = view.d / (view.d + z);
    out.x = (view.cx + (x - view.cx) * k - view.x0) / view.w;
    out.y = (view.cy + (y - view.cy) * k - view.y0) / view.h;
    return out;
  };

  // ---------- a frame
  let clock = 0,
    lastNow = 0,
    frameK = 0,
    slow = 0,
    fast = 0;
  G.hurt = 0;
  G.flat = false; // replay frames: plain cell colours seen square-on, no grain, so the GIF stays clean pixel art
  G.q = 1; // resolution scale, and
  G.fx = 2; // effects level (2 everything, 1 fewer particles and no lens blur, 0 no surface shading either)
  G.ms = 0; // CPU time of the last frames, smoothed (for the tests)
  G.gap = 16.7;
  const pin = /[?&]gq=([\d.]+)/.exec(location.search); // ?gq=1 pins the quality (screenshots on slow test machines)
  const tmp = { x: 0, y: 0 };
  G.time = () => clock;
  G.render = function () {
    const t0 = performance.now();
    renderer.info.reset();
    sizeTargets();
    const now = t0,
      gap = now - lastNow,
      flat = G.flat;
    let dt = 0;
    if (!flat) {
      if (state !== 'pause') dt = Math.min(0.1, gap / 1000);
      clock += dt;
      // quality governor: a run of long frames first trims effects, then the internal resolution
      if (gap < 200 && state === 'play' && !pin) {
        G.gap += (gap - G.gap) * 0.05;
        if (gap > 25) slow++;
        else fast++;
        if (slow + fast >= 90) {
          if (slow > 50) {
            if (G.fx > 1) G.fx = 1;
            else if (G.q > 0.8) G.q = 0.8;
            else if (G.fx > 0) G.fx = 0;
            else if (G.q > 0.5) G.q -= 0.15;
          }
          slow = fast = 0;
        }
      }
      lastNow = now;
      frameK++;
    }
    if (pin) G.q = Math.max(0.4, Math.min(1, +pin[1] || 1));
    const sk = shake && !flat ? shake * dpr : 0;
    setCamera(flat, sk ? ((rand() - 0.5) * sk) / scale : 0, sk ? ((rand() - 0.5) * sk) / scale : 0);
    // world data and light for the rows on screen (plus a margin so light can flood in from off-screen)
    const rows = Math.ceil(cv.height / scale) + 2,
      y0 = Math.floor(cam.y);
    const d0 = Math.max(0, Math.min(H - 1, y0 - 2)),
      d1 = Math.max(d0 + 1, Math.min(H, y0 + rows + 6));
    packData(d0, d1);
    const n0 = Math.max(0, Math.min(H - 1, y0 - 34)),
      n1 = Math.max(n0 + 1, Math.min(H, y0 + rows + 34));
    if (G.q >= 0.8 || frameK & 1 || flashes.length || flat) computeLight(n0, n1);
    // the battlefield behind the cut, once per map
    if (fieldSeed !== seed) {
      clearField();
      buildField3D(G);
      stat.flush();
      fieldSeed = seed;
    }
    const showField = !flat && cam.y < SKY + 40;
    if (terrain) terrain.visible = showField;
    stat.mesh.visible = showField && stat.n > 0;
    for (const m of ridges) m.visible = showField;
    // everything that moves
    dyn.n = 0;
    spr.n = 0;
    draw3D(G, dt, flat);
    dyn.flush();
    spr.flush();

    // uniforms
    const storm = rainUntil > game.t ? 1 : 0,
      ss = (scale * rts.scene.width) / cv.width;
    haze.set(0.2 + skyFlash * 0.2, 0.1 + skyFlash * 0.12, 0.085 + skyFlash * 0.06);
    if (storm) haze.set(0.07, 0.08, 0.11);
    for (const m of ridges) m.material.uniforms.uCol.value.set(m.userData.col[0] + skyFlash * 0.08, m.userData.col[1] + skyFlash * 0.05, m.userData.col[2] + skyFlash * 0.03);
    slabU.uRect.value.set(view.x0 - 1, view.y0 - 1, view.w + 2, view.h + 2);
    slabU.uTime.value = clock;
    slabU.uSeed.value = (seed % 997) * 0.37;
    slabU.uSculpt.value = G.fx > 0 ? 1 : 0;
    slabU.uDetail.value = flat ? 0 : Math.max(0, Math.min(1, (ss - 2.4) / 2.2));
    gradU.value = G.fx > 0 && !flat ? 1 : 0;
    G.project(0, SKY - 9, 250, tmp);
    skyU.uView.value.set(flat ? (SKY - 6 - cam.y) / view.h : tmp.y, view.h, cam.x, view.w);
    skyU.uTime.value = clock;
    skyU.uRain.value = storm;
    skyU.uSkyFlash.value = skyFlash;
    skyU.uPush.value = typeof PUSH_WARN !== 'undefined' && game.pushAt && state === 'play' && game.t >= game.pushAt - PUSH_WARN ? 1 : 0;
    skyU.uFlat.value = flat ? 1 : 0;
    skyU.uSeed.value = (seed % 997) * 0.37;
    skyU.uRes.value.set(rts.scene.width, rts.scene.height);
    const fu = skyU.uFlare.value;
    fu.fill(0);
    for (let k = 0; k < Math.min(4, flares.length); k++) {
      G.project(flares[k].x, flares[k].y, 30, tmp);
      fu[k * 4] = tmp.x;
      fu[k * 4 + 1] = tmp.y;
      fu[k * 4 + 2] = 1;
    }
    const pl = terU.uPL.value;
    pl.fill(0);
    let pn = 0;
    for (const f of flashes) {
      if (pn >= 6 || f.y > SKY + 14 || f.cold) continue;
      pl[pn * 4] = f.x;
      pl[pn * 4 + 1] = -f.y + 2;
      pl[pn * 4 + 2] = -3;
      pl[pn * 4 + 3] = Math.min(2.5, f.r / 12) * (f.life / f.max);
      pn++;
    }
    for (const f of flares) {
      if (pn >= 6) break;
      pl[pn * 4] = f.x;
      pl[pn * 4 + 1] = -f.y;
      pl[pn * 4 + 2] = -30;
      pl[pn * 4 + 3] = 2.2;
      pn++;
    }
    terU.uTime.value = clock;
    terU.uRain.value = storm;

    // scene
    renderer.setRenderTarget(rts.scene);
    renderer.clear(true, true, false);
    renderer.render(scene, camera);
    // bloom: the over-bright bits, blurred at two sizes
    brightU.uTex.value = rts.scene.texture;
    pass(mBright, rts.a1, brightU.uRes);
    const blur = (src, dst, dx, dy) => {
      blurU.uTex.value = src.texture;
      blurU.uDir.value.set(dx, dy);
      pass(mBlur, dst, blurU.uRes);
    };
    blur(rts.a1, rts.a2, 1, 0);
    blur(rts.a2, rts.a1, 0, 1);
    blur(rts.a1, rts.b2, 1, 0);
    blur(rts.b2, rts.b1, 0, 1.6);
    if (G.fx > 0) {
      blur(rts.b1, rts.b2, 1.6, 0);
      blur(rts.b2, rts.b1, 0, 1);
    }
    // to the screen: shockwaves, bloom, grade, vignette, grain
    postU.uScene.value = rts.scene.texture;
    postU.uB1.value = rts.a1.texture;
    postU.uB2.value = rts.b1.texture;
    postU.uTime.value = clock;
    postU.uShake.value.set(0, 0);
    const wv = postU.uWave.value;
    wv.fill(0);
    let wn = 0;
    for (let k = flashes.length - 1; k >= 0 && wn < 6; k--) {
      const f = flashes[k];
      if (f.r < 7) continue;
      const a = 1 - f.life / f.max;
      wv[wn * 4] = ((f.x - cam.x) * scale) / cv.width;
      wv[wn * 4 + 1] = 1 - ((f.y - cam.y) * scale) / cv.height;
      wv[wn * 4 + 2] = (f.r * (0.4 + a * 2.6) * scale) / cv.width;
      wv[wn * 4 + 3] = Math.min(1.4, f.r / 16) * (1 - a) * (1 - a);
      wn++;
    }
    if (!flat) G.hurt *= 0.94;
    postU.uHurt.value = G.hurt;
    postU.uTop.value = !flat && (state === 'play' || state === 'pause') ? Math.min(0.3, (140 * dpr) / cv.height) : 0;
    postU.uGrain.value = flat ? 0 : 1;
    postU.uTilt.value = flat || G.fx < 2 ? 0 : 1;
    postU.uGlow.value = flat ? 0 : Math.max(0, Math.min(1, (cam.y + view.h * 0.5 - SKY - 90) / 240));
    pass(mPost, null, postU.uRes);
    if (!flat) G.ms += (performance.now() - t0 - G.ms) * 0.05;
  };
  G.info = () => ({ hdr: HDR, q: G.q, fx: G.fx, ms: +G.ms.toFixed(2), gap: +G.gap.toFixed(1), boxes: dyn.n, sprites: spr.n, field: stat.n, calls: renderer.info.render.calls, tris: renderer.info.render.triangles });
  G.ok = true;
  return G;
})();
