// 3D-Nachtfahrt für die Ziel-App: gezeichnet mit WebGL, keine Bibliothek, keine Bilder.
// const s = Stadt(canvas);  s.set({ goal: 0..1, speed, free, plate, horizon });  goal 0 = kein Ziel
{
const LEN = 96; // Länge eines Stadtstücks, wiederholt sich endlos
const BEND = `uniform mat4 P;uniform vec3 T;uniform vec2 R;uniform float C,F;varying float d;
vec4 bend(vec3 p){p=vec3(p.x*R.x,p.y,p.z*R.x)+T;d=length(p-vec3(.95,3.5,9.8));float k=max(0.,-p.z);p.x+=C*k*k;p.y=p.y*F-.00055*k*k;return P*vec4(p,1.);}`;
const FOG = `const vec3 HZ=vec3(.95,.42,.36);vec3 fog(vec3 c,float d){return mix(c,HZ*.72,1.-exp(-d*d*.00016));}`;
const V1 = BEND + `attribute vec3 a,n;attribute vec4 c;varying vec3 v,o;varying vec4 k;void main(){v=a;o=vec3(n.x*R.x,n.y,n.z*R.x);k=c;gl_Position=bend(a);}`;
const F1 = `precision highp float;varying vec3 v,o;varying vec4 k;varying float d;uniform vec3 tint;uniform float A,tm,lamp;uniform sampler2D X;` + FOG + `
float h(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
void main(){vec3 c=k.rgb;float m=k.a;vec3 e=mix(vec3(1.,.52,.35),vec3(.2,.07,.28),smoothstep(-.1,.8,o.y));
if(m<.5)c=c*(.35+.55*max(o.y,0.)+.5*max(-o.z,0.));
else if(m<1.5){vec2 u=abs(o.x)>.5?v.zy:v.xy;
  if(o.y>.5)c*=.5;else{float s=clamp(d*.006,.03,.3);vec2 g=vec2(u.x/1.6,(u.y-3.6)/2.7),f=fract(g),i=floor(g);
  float w=smoothstep(.2-s,.2+s,f.x)*smoothstep(.8+s,.8-s,f.x)*smoothstep(.18-s,.18+s,f.y)*smoothstep(.82+s,.82-s,f.y);
  float r=h(i+floor(k.r*900.+.5));vec3 l=mix(vec3(1.,.62,.28),vec3(1.,.83,.55),h(i.yx+3.));if(r>.93)l=vec3(1.,.36,.5);
  vec3 wall=c*(.55+.25*abs(o.x))+vec3(1.,.42,.2)*exp(-u.y*.2)*.2;
  c=u.y>3.6?mix(wall,r>.52?l*(.65+.35*h(i+7.)):c*.35,w):wall;
  if(u.y<3.1){float q=u.x/4.2,b=h(vec2(floor(q),floor(k.r*900.+.5))),z=fract(q);vec3 sh=b>.75?vec3(1.,.3,.47):b>.45?vec3(1.,.72,.38):b>.25?vec3(.45,.85,.8):vec3(.2,.1,.24);
    float t=smoothstep(.06,.1,z)*smoothstep(.94,.9,z)*smoothstep(.3,.45,u.y)*smoothstep(2.75,2.6,u.y);c=mix(wall,sh*(.55+.4*u.y/3.),t);}
  else if(u.y<3.5)c=wall*1.7;}}
else if(m<2.5){}
else if(m<3.5)c=tint*(.24+.46*max(o.y,0.)+.2*max(o.z,0.)*smoothstep(.2,.9,v.y))+e*.2*(1.-abs(o.z)*.5);
else if(m<4.5)c=o.y>.5&&v.z>-.5&&v.z<1.15?tint*(.5+.3*o.y):vec3(.05,.02,.07)+e*(.16+.5*smoothstep(.3,.62,o.y));
else if(m<5.5)c=texture2D(X,k.xy).rgb;
else c=mix(vec3(.42,.34,.42),vec3(1.),lamp)*texture2D(X,k.xy).rgb;
gl_FragColor=vec4(fog(c,d)*A,1.);}`;
const V2 = BEND + `attribute vec3 a;varying vec2 q;void main(){q=a.xz;gl_Position=bend(a);}`;
const F2 = `precision highp float;varying vec2 q;varying float d;uniform float off,tm,dest,cx;` + FOG + `
void main(){float x=q.x,z=q.y,s=z-off,ax=abs(x);vec3 c=vec3(.06,.022,.085);float al=mix(.8,.62,clamp(d*.02,0.,1.));
float side=smoothstep(4.75,4.85,ax);c=mix(c,vec3(.15,.075,.17),side);al=mix(al,.95,side);c+=vec3(.5,.3,.4)*smoothstep(.09,.03,abs(ax-4.8))*.5;
float w=.05+d*.0016;c+=vec3(1.,.9,.8)*.75*smoothstep(w+.05,w,ax)*step(fract(s/6.),.45);
float lz=mod(s,16.)-8.;c+=vec3(1.,.55,.25)*.55*exp(-(pow(ax-4.6,2.)*.22+lz*lz*.07));
float r=x-1.75;
if(dest<-1.){float on=smoothstep(-2.4,-3.6,z)*smoothstep(dest-.4,dest+.6,z);vec3 rc=mix(vec3(1.,.3,.46),vec3(1.,.66,.3),clamp(-z/45.,0.,1.));
  float fl=fract(-z*.3-tm*1.5+abs(r)*.75);c+=rc*on*(exp(-r*r*3.2)*.55+smoothstep(.42,.34,abs(r))*(.35+.65*smoothstep(.0,.12,fl)*smoothstep(.62,.4,fl)));
  float D=length(vec2(r,(z-dest)*.8)),pr=fract(tm*.55);c+=vec3(1.,.5,.6)*(smoothstep(.16,.0,abs(D-pr*4.2))*(1.-pr)*1.3+exp(-D*D*.5)*.8);}
c*=1.-.85*exp(-(r*r*.9+z*z*.17)*1.1);
c+=vec3(1.,.08,.14)*.34*exp(-(r*r*.9+pow(z-3.2,2.)*.6))+vec3(1.,.85,.62)*.3*exp(-(r*r*.55+pow(z+5.6,2.)*.09));
c+=vec3(1.,.9,.7)*.45*exp(-(pow(x+1.6,2.)*.7+pow(z-cx-4.6,2.)*.1));
gl_FragColor=vec4(fog(c,d*.93),al);}`;
const V3 = BEND + `attribute vec3 a;attribute vec4 c;uniform float S;varying vec3 k;void main(){k=c.rgb;gl_Position=bend(a);gl_PointSize=min(S*c.a/max(1.,gl_Position.w),420.);}`;
const F3 = `precision mediump float;varying vec3 k;varying float d;uniform float A;void main(){float r=length(gl_PointCoord-.5)*2.,g=max(0.,1.-r);gl_FragColor=vec4(k*(g*g*.55+pow(g,9.))*A*(.35+.65*exp(-d*.012)),1.);}`;
const V4 = BEND + `attribute vec2 a;uniform vec2 B;varying vec2 q;void main(){q=a;vec4 p=bend(vec3(0.));gl_Position=p+vec4(a.x*B.x*P[0][0],(a.y+1.)*B.y*P[1][1],0.,0.);}`;
const F4 = `precision highp float;varying vec2 q;varying float d;uniform float mode;void main(){
if(mode<.5){float g=exp(-q.x*q.x*9.)*pow(max(0.,.5-q.y*.5),1.4)+.8*exp(-q.x*q.x*90.)*max(0.,.5-q.y*.5);gl_FragColor=vec4(vec3(1.,.34,.5)*g*.75,0.);return;}
vec2 p=q*vec2(1.,1.),t=p-vec2(0.,-.95);float c=length(p-vec2(0.,.28)),s=.035,m=max(smoothstep(.62+s,.62,c),smoothstep(s,0.,abs(t.x)-t.y*.587)*smoothstep(.93,.91,t.y)*step(0.,t.y));
vec3 k=mix(vec3(1.),vec3(1.,.31,.47),smoothstep(.29,.25,c));k*=.86+.14*smoothstep(-.8,.6,p.y+p.x*.5);gl_FragColor=vec4(k*m,m);}`;
const V5 = `attribute vec2 a;varying vec2 q;void main(){q=a*.5+.5;gl_Position=vec4(a,.9999,1.);}`;
const F5 = `precision highp float;varying vec2 q;uniform float hz,asp,C,tm;float h(vec2 p){return fract(sin(dot(p,vec2(12.9,78.2)))*43758.5);}
void main(){float y=(q.y-hz)/(1.-hz),x=(q.x-.5)*asp;vec3 c=mix(vec3(1.,.55,.32),vec3(.8,.24,.4),smoothstep(-.02,.28,y));c=mix(c,vec3(.31,.09,.33),smoothstep(.2,.6,y));c=mix(c,vec3(.12,.035,.16),smoothstep(.5,1.,y));
float sx=x-.02-C*95.;c+=vec3(1.,.5,.25)*.5*exp(-(sx*sx*9.+y*y*22.));
vec2 g=q*vec2(asp,1.)*70.,i=floor(g);float s=h(i);if(s>.965)c+=vec3(1.,.9,.95)*smoothstep(.35,0.,length(fract(g)-.5))*smoothstep(.35,.8,y)*(.4+.5*sin(tm*2.+s*400.));
float tx=abs(x+.15-C*70.),b=max(step(tx,.0045+.006*(1.-smoothstep(0.,.3,y)))*step(y,.36),max(step(tx,.026-.3*abs(y-.335))*step(abs(y-.335),.028),step(tx,.0016)*step(y,.47)));
c=mix(c,vec3(.27,.08,.29),b*step(0.,y));c+=vec3(1.,.15,.2)*exp(-(tx*tx+pow((y-.475)*.8,2.))*9000.)*(.5+.5*sin(tm*3.));gl_FragColor=vec4(c,1.);}`;

window.Stadt = cv => {
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const st = { goal: 0, speed: 3, free: true, plate: '', horizon: 0 };
  let gl, pr, buf, tex, W = 0, H = 0, q = Math.min(2, devicePixelRatio || 1), off = 0, prog = 0, spd = 5, lamp = 0, last = 0, tm = 0, raf = 0, slow = 0, skip = false, P, hz = .5, C = 0;
  const cars = [{ z: -30, t: [.75, .18, .3] }, { z: -75, t: [.25, .27, .42] }, { z: -120, t: [.8, .78, .82] }];
  const parked = [[3.85, -9, [.35, .2, .45]], [-3.7, -25, [.7, .68, .74]], [3.85, -41, [.2, .24, .4]], [-3.7, -57, [.55, .16, .28]], [3.85, -73, [.75, .73, .78]], [-3.7, -89, [.26, .2, .34]]];

  function prg(v, f) {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const x = gl.createShader(t); gl.shaderSource(x, (t === gl.VERTEX_SHADER ? 'precision highp float;' : '') + s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); }
    gl.linkProgram(p); const u = {}, a = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES); i++) { const n = gl.getActiveAttrib(p, i).name; a[n] = gl.getAttribLocation(p, n); }
    return { p, u, a };
  }
  const vbo = (d, n, lay) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(d), gl.STATIC_DRAW); return { b, c: d.length / n, n, lay }; };
  // Formen: je Ecke Ort(3), Richtung(3), Farbe(3), Material(1)
  const quad = (o, p, n, c, m) => { for (const i of [0, 1, 2, 0, 2, 3]) o.push(...p[i], ...n, ...(Array.isArray(c[0]) ? c[i] : c), m); };
  function box(o, x0, x1, y0, y1, z0, z1, c, m) {
    quad(o, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], c, m); quad(o, [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], [0, 0, -1], c, m);
    quad(o, [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], c, m); quad(o, [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], [1, 0, 0], c, m);
    quad(o, [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [0, 1, 0], c, m);
  }
  function loft(o, st, m, e) { // runde Karosserie aus Querschnitten [z, halbe Breite, unten, oben]
    const K = 20, sp = (c, p) => Math.sign(c) * Math.abs(c) ** p;
    const ring = ([z, w, a, b]) => [...Array(K)].map((_, i) => { const t = i / K * 6.2832; return [w * sp(Math.cos(t), e), (a + b) / 2 + (b - a) / 2 * sp(Math.sin(t), e), z]; });
    const R = st.map(ring), N = R.map((r, j) => r.map((p, i) => { const a = r[(i + 1) % K], b = r[(i + K - 1) % K], f = R[Math.min(j + 1, R.length - 1)][i], g = R[Math.max(j - 1, 0)][i], u = a.map((v, k) => v - b[k]), v = f.map((x, k) => x - g[k]); let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const l = Math.hypot(...n) || 1; return n.map(x => x / l); }));
    for (let j = 0; j < R.length - 1; j++) for (let i = 0; i < K; i++) { const k = (i + 1) % K; for (const [a, b] of [[j, i], [j, k], [j + 1, k], [j, i], [j + 1, k], [j + 1, i]]) o.push(...R[a][b], ...N[a][b], 1, 1, 1, m); }
    for (const [j, s] of [[0, -1], [R.length - 1, 1]]) for (let i = 1; i < K - 1; i++) for (const b of [0, i, i + 1]) o.push(...R[j][b], 0, .1, s, 1, 1, 1, m);
  }
  function ball(o, x, y, z, r, c) { const p = (i, j) => { const a = i / 6 * Math.PI, b = j / 10 * 6.2832; return [Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)]; }; for (let i = 0; i < 6; i++) for (let j = 0; j < 10; j++) for (const [k, l] of [[i, j], [i + 1, j], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i, j + 1]]) { const n = p(k, l); o.push(x + n[0] * r, y + n[1] * r, z + n[2] * r, ...n, ...c, 0); } }
  function carMesh(taxi) {
    const o = [];
    loft(o, [[-2.2, .66, .42, .66], [-2.05, .82, .32, .76], [-1.5, .91, .27, .86], [-.8, .93, .26, .92], [.4, .93, .26, .95], [1.5, .92, .27, .97], [2, .87, .31, .97], [2.17, .77, .4, .9]], 3, .55);
    loft(o, [[-1.15, .72, .8, .92], [-.75, .72, .8, 1.16], [-.25, .69, .8, 1.4], [.4, .68, .8, 1.47], [1, .67, .8, 1.43], [1.5, .67, .8, 1.24], [1.95, .69, .8, .98]], 4, .5);
    for (const x of [-.86, .86]) for (const z of [-1.35, 1.35]) { const K = 14; for (let i = 0; i < K; i++) { const p = i / K * 6.2832, r = (i + 1) / K * 6.2832, y = t => .33 + .33 * Math.sin(t), zz = t => z + .33 * Math.cos(t); quad(o, [[x - .1, y(p), zz(p)], [x + .1, y(p), zz(p)], [x + .1, y(r), zz(r)], [x - .1, y(r), zz(r)]], [0, Math.sin(p), Math.cos(p)], [.05, .03, .06], 0); for (const s of [-.1, .1]) o.push(x + s, .33, z, s * 10, 0, 0, .3, .26, .33, 0, x + s, y(p), zz(p), s * 10, 0, 0, .06, .04, .07, 0, x + s, y(r), zz(r), s * 10, 0, 0, .06, .04, .07, 0); } }
    box(o, -.72, .72, .765, .8, 2.1, 2.185, [1, .13, .2], 2); for (const s of [-1, 1]) { box(o, Math.min(s * .8, s * .5), Math.max(s * .8, s * .5), .7, .83, 2.02, 2.19, [1, .2, .26], 2); box(o, Math.min(s * .74, s * .44), Math.max(s * .74, s * .44), .58, .68, -2.2, -2.08, [1, .95, .8], 2); }
    if (taxi) {
      quad(o, [[-.42, .43, 2.2], [.42, .43, 2.2], [.42, .63, 2.2], [-.42, .63, 2.2]], [0, 0, 1], [[0, .5, 0], [1, .5, 0], [1, 0, 0], [0, 0, 0]], 5);
      box(o, -.4, .4, 1.45, 1.74, .3, .54, [.02, .55, 0], 6); quad(o, [[-.4, 1.45, .55], [.4, 1.45, .55], [.4, 1.74, .55], [-.4, 1.74, .55]], [0, 0, 1], [[0, 1, 0], [1, 1, 0], [1, .5, 0], [0, .5, 0]], 6);
    }
    return o;
  }
  function city() {
    let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, o = [], hal = [];
    for (const side of [-1, 1]) {
      for (let z = 0; z < LEN - .1;) { let w = 8 + Math.floor(rnd() * 4) * 1.6; if (LEN - z - w < 8) w = LEN - z; const h = 11.7 + Math.floor(rnd() * 4) * 2.7, a = 8.2, b = 19, t = rnd(), c = [.17 + t * .1, .075 + t * .04, .21 + rnd() * .07]; box(o, side > 0 ? a : -b, side > 0 ? b : -a, 0, h, -z - w, -z, c, 1); box(o, side > 0 ? a - .25 : -b, side > 0 ? b : -a + .25, h, h + .35, -z - w, -z, [.3, .14, .3], 0); if (rnd() > .4) box(o, side > 0 ? a + 2 : -b, side > 0 ? b : -a - 2, h + .3, h + 2.4, -z - w + 1, -z - 1, [.12, .05, .16], 0); z += w; }
      for (let i = 0; i < 6; i++) { const z = -8 - i * 16, x = side * 5.5; box(o, x - .06, x + .06, 0, 5.2, z - .06, z + .06, [.35, .2, .36], 0); box(o, Math.min(x, x - side * 1.1), Math.max(x, x - side * 1.1), 5.15, 5.25, z - .06, z + .06, [.35, .2, .36], 0); box(o, x - side * 1.1 - .22, x - side * 1.1 + .22, 5, 5.15, z - .12, z + .12, [1, .85, .55], 2); hal.push(x - side * 1.1, 5, z, 1, .62, .28, 5.4); }
      for (let i = 0; i < 6; i++) { const z = -i * 16 - .5, x = side * 6.6, h = 2.6 + rnd(); box(o, x - .1, x + .1, 0, 1.8, z - .1, z + .1, [.16, .08, .14], 0); for (const [r, y, d] of [[1.15, h, 0], [.8, h + .75, .3]]) ball(o, x, y, z + d, r, [.3, .17, .33]); }
    }
    return [o, hal];
  }
  function label() { // Kennzeichen und Taxischild als kleine Textur
    const c = document.createElement('canvas'); c.width = 512; c.height = 256; const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 512, 128); g.fillStyle = '#c8202d'; for (const y of [3, 14, 108, 119]) g.fillRect(0, y, 512, 5); g.fillStyle = '#1c49a8'; g.fillRect(0, 0, 58, 128); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 40px Barlow,Arial,sans-serif'; g.fillText('A', 29, 88);
    g.fillStyle = '#111'; g.font = '700 84px Barlow,Arial,sans-serif'; g.fillText(st.plate, 285, 67, 430);
    g.fillStyle = '#ffc72c'; g.fillRect(0, 128, 512, 128); g.fillStyle = '#2b1038'; g.font = '700 112px Barlow,Arial,sans-serif'; g.fillText('TAXI', 256, 197);
    gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  function init() {
    pr = { solid: prg(V1, F1), road: prg(V2, F2), halo: prg(V3, F3), pin: prg(V4, F4), sky: prg(V5, F5) };
    const S = { a: [3, 0], n: [3, 3], c: [4, 6] }, [o, hal] = city(), rd = [];
    for (let z = 12; z > -190;) { const n = z - (z > -40 ? 2 : 6); for (const [x, y] of [[-9, z], [9, z], [9, n], [-9, z], [9, n], [-9, n]]) rd.push(x, 0, y); z = n; }
    buf = { city: vbo(o, 10, S), taxi: vbo(carMesh(true), 10, S), car: vbo(carMesh(false), 10, S), road: vbo(rd, 3, { a: [3, 0] }), lamps: vbo(hal, 7, { a: [3, 0], c: [4, 3] }), head: vbo([-.6, .63, -2.3, 1, .92, .72, 3.4, .6, .63, -2.3, 1, .92, .72, 3.4], 7, { a: [3, 0], c: [4, 3] }), tail: vbo([-.65, .77, 2.3, 1, .1, .16, 1.7, .65, .77, 2.3, 1, .1, .16, 1.7], 7, { a: [3, 0], c: [4, 3] }), sign: vbo([0, 1.6, .6, 1, .6, .1, 5], 7, { a: [3, 0], c: [4, 3] }), glow: vbo([0, 0, 0, 1, .3, .46, 15], 7, { a: [3, 0], c: [4, 3] }), q2: vbo([-1, -1, 1, -1, -1, 1, 1, 1], 2, { a: [2, 0] }) };
    tex = gl.createTexture(); label();
  }
  let cur;
  function use(n) { cur = pr[n]; gl.useProgram(cur.p); const u = cur.u; if (u.P) gl.uniformMatrix4fv(u.P, false, P); if (u.C) gl.uniform1f(u.C, C); if (u.F) gl.uniform1f(u.F, 1); if (u.A) gl.uniform1f(u.A, 1); if (u.tm) gl.uniform1f(u.tm, tm); if (u.R) gl.uniform2f(u.R, 1, 0); if (u.T) gl.uniform3f(u.T, 0, 0, 0); if (u.S) gl.uniform1f(u.S, H * q); if (u.lamp) gl.uniform1f(u.lamp, lamp); }
  function dr(b, x = 0, y = 0, z = 0, mode = gl.TRIANGLES) { gl.bindBuffer(gl.ARRAY_BUFFER, b.b); for (const k in b.lay) { const l = cur.a[k]; if (l == null) continue; gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, b.lay[k][0], gl.FLOAT, false, b.n * 4, b.lay[k][1] * 4); } if (cur.u.T) gl.uniform3f(cur.u.T, x, y, z); gl.drawArrays(mode, 0, b.c); }
  function cam() { // Blick von hinten oben, Horizont unter dem Text
    const f = 1.72, as = W / H, e = [.95, 3.5, 9.8], n = .5, r = 400, sh = (1 - 2 * hz) * -1, fx = f / as;
    P = new Float32Array([fx, 0, 0, 0, 0, f, 0, 0, 0, -sh, -(r + n) / (r - n), -1, -e[0] * fx, -e[1] * f + sh * e[2], ((r + n) * e[2] - 2 * r * n) / (r - n), e[2]]);
  }
  function size() { const r = cv.getBoundingClientRect(); if (!r.width) return; W = r.width; H = r.height; cv.width = Math.round(W * q); cv.height = Math.round(H * q); }
  function scene() {
    gl.viewport(0, 0, cv.width, cv.height); const y = st.horizon || H * .5; hz = 1 - Math.min(.66, Math.max(.44, y / H)); cam();
    const base = off % LEN, dest = st.goal || prog > .02 ? -(11 + (1 - prog) ** 1.3 * 60) : 0, near = cars.reduce((a, c) => c.z > -40 && c.z > a && c.z < 8 ? c.z : a, -99);
    gl.disable(gl.BLEND); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); gl.disable(gl.DEPTH_TEST);
    use('sky'); gl.uniform1f(cur.u.hz, hz); gl.uniform1f(cur.u.asp, W / H); dr(buf.q2, 0, 0, 0, gl.TRIANGLE_STRIP);
    const halos = (F, A) => { use('halo'); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false); gl.uniform1f(cur.u.F, F); gl.uniform1f(cur.u.A, A); for (let i = 0; i < 2; i++) dr(buf.lamps, 0, 0, base - i * LEN, gl.POINTS); gl.uniform2f(cur.u.R, -1, 0); for (const c of cars) if (c.z < 7) dr(buf.head, -1.6, 0, c.z, gl.POINTS); gl.depthMask(true); };
    const solids = (F, A) => { use('solid'); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.uniform1f(cur.u.F, F); gl.uniform1f(cur.u.A, A); for (let i = -1; i < 2; i++) dr(buf.city, 0, 0, base - i * LEN); for (const [x, z, t] of parked) for (let i = 0; i < 2; i++) { const zz = z + base - i * LEN; if (zz > 11 || zz < -110) continue; gl.uniform3f(cur.u.tint, ...t); gl.uniform2f(cur.u.R, x < 0 ? -1 : 1, 0); dr(buf.car, x, 0, zz); } gl.uniform2f(cur.u.R, -1, 0); for (const c of cars) { gl.uniform3f(cur.u.tint, ...c.t); dr(buf.car, -1.6, 0, c.z); } };
    solids(-1, .8); halos(-1, .75); gl.clear(gl.DEPTH_BUFFER_BIT); // Spiegelung auf nasser Straße
    use('road'); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.uniform1f(cur.u.off, off % 480); gl.uniform1f(cur.u.dest, dest); gl.uniform1f(cur.u.cx, near); gl.depthMask(false); dr(buf.road); gl.depthMask(true);
    solids(1, 1); halos(1, 1);
    if (dest) { gl.disable(gl.DEPTH_TEST); const k = Math.min(1, prog * 12 + .15), D = 9.8 - dest; use('halo'); gl.uniform1f(cur.u.A, k * .8); dr(buf.glow, 1.75, 1.6 + D * .05, dest, gl.POINTS); use('pin'); gl.blendFunc(gl.ONE, gl.ONE); gl.uniform1f(cur.u.mode, 0); gl.uniform2f(cur.u.B, 1.1 + D * .012, 9); dr(buf.q2, 1.75, 0, dest, gl.TRIANGLE_STRIP); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.uniform1f(cur.u.mode, 1); const s = (.62 + D * .042) * k; gl.uniform2f(cur.u.B, s, s); dr(buf.q2, 1.75, .35 + .16 * Math.sin(tm * 2.4), dest, gl.TRIANGLE_STRIP); }
    gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.clear(gl.DEPTH_BUFFER_BIT); use('solid'); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform3f(cur.u.tint, 1, .97, 1); const by = .012 * Math.sin(tm * 11) * Math.min(1, spd / 6); dr(buf.taxi, 1.75, by, 0);
    use('halo'); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.disable(gl.DEPTH_TEST); gl.uniform1f(cur.u.A, spd < 1 ? .8 : .42); dr(buf.tail, 1.75, by, 0, gl.POINTS); if (lamp > .02) { gl.uniform1f(cur.u.A, lamp * .4); dr(buf.sign, 1.75, by, 0, gl.POINTS); }
  }
  function tick(now) {
    if (!cv.isConnected) { raf = 0; gl.getExtension('WEBGL_lose_context')?.loseContext(); return; }
    raf = requestAnimationFrame(tick);
    if (document.hidden || !W || !cv.offsetParent || cv.getBoundingClientRect().bottom < 0 || gl.isContextLost()) { last = now; return; }
    if (st.speed < 4 && !st.goal && (skip = !skip)) return; // Akku: beim Warten nur halb so viele Bilder
    const raw = now - last, dt = Math.min(.05, raw / 1000); last = now;
    if (raw < 200) { slow = slow * .96 + raw * .04; if (slow > (st.goal ? 25 : 42) && q > 1 && tm > 3) { q = Math.max(1, q - .5); slow = 0; size(); } } // langsames Handy: weniger Bildpunkte
    tm += dt; spd += (st.speed - spd) * Math.min(1, dt * 1.5); off += spd * dt; lamp += ((st.free ? 1 : 0) - lamp) * Math.min(1, dt * 5); prog += (st.goal - prog) * Math.min(1, dt * (st.goal < prog ? 4 : .9)); C = Math.sin(off * .011) * .0011;
    for (const c of cars) { c.z += (spd + 8) * dt; if (c.z > 14) c.z = -115 - Math.random() * 40; }
    scene();
  }
  function start() { init(); size(); if (calm) { prog = st.goal; lamp = +st.free; scene(); } else if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } }
  try { gl = cv.getContext('webgl', { alpha: false, antialias: true, powerPreference: 'low-power' }); if (!gl) return null; start(); } catch (e) { console.warn('3D aus', e); cancelAnimationFrame(raf); return null; }
  cv.addEventListener('webglcontextlost', e => e.preventDefault()); cv.addEventListener('webglcontextrestored', () => { init(); size(); });
  const ro = new ResizeObserver(() => { size(); if (calm) scene(); }); ro.observe(cv);
  document.fonts?.ready.then(() => { if (!gl.isContextLost()) { label(); if (calm) scene(); } });
  return { set(n) { const p = st.plate; Object.assign(st, n); if (gl.isContextLost()) return; if (st.plate !== p) label(); if (calm) { prog = st.goal; lamp = +st.free; scene(); } } };
};
}
