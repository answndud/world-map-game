export const FULL = `#version 300 es
void main(){ vec2 p = vec2(gl_VertexID==1?3.:-1., gl_VertexID==2?3.:-1.); gl_Position = vec4(p,0,1); }`;

// 화면의 각 점에서 지구 위의 위치를 구하고, 켜진 나라의 불빛만 고른다. 본 화면과 번짐이 함께 쓴다.
const COMMON = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform vec2 uC; uniform float uF, uD; uniform mat3 uB;
uniform sampler2D uIds, uState, uLights;
uniform vec4 uWave[4];   // 시작점, 번진 각도
uniform vec4 uWaveP[4];  // 나라 번호, 목표 밝기, 물결 세기, 번짐 폭
out vec4 o;
const float PI = 3.14159265;
float hash(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float level(float id, float rev[4]){
  for(int k=0;k<4;k++) if(id==uWaveP[k].x && id>0.) return rev[k];
  return texelFetch(uState, ivec2(int(id),0),0).r;
}
vec3 lights(vec3 w, vec2 uv, float lod){
  vec2 t = uv*vec2(4096.,2048.)-.5, f = fract(t); ivec2 b = ivec2(floor(t));
  float rev[4];
  float jitter = hash(floor(uv*vec2(4096.,2048.)))-.5;
  for(int k=0;k<4;k++){
    float d = uWave[k].w - acos(clamp(dot(w,uWave[k].xyz),-1.,1.)), s = uWaveP[k].w;
    float on = smoothstep(0., s, d + jitter*s*.9);
    rev[k] = uWaveP[k].y * on * (1. + 1.3*exp(-max(d,0.)/s*1.1)*step(.001,uWaveP[k].z));
  }
  float L = 0.;
  for(int j=0;j<2;j++) for(int i=0;i<2;i++){
    ivec2 q = ivec2((b.x+i+4096)%4096, clamp(b.y+j,0,2047));
    float id = floor(texelFetch(uIds,q,0).r*255.+.5);
    L += (i==0?1.-f.x:f.x)*(j==0?1.-f.y:f.y)*level(id,rev);
  }
  if(L<=.001) return vec3(0);
  float v = textureLod(uLights, uv, lod).r * L;
  vec3 c = mix(vec3(1.,.50,.17), vec3(1.,.86,.62), smoothstep(.15,.85,v));
  return c * pow(v,1.15) * 1.55;
}
// q: 초점 거리로 나눈 화면 좌표. 지구에 닿으면 true
bool hit(vec2 q, out vec3 p){
  float a = dot(q,q)+1., disc = uD*uD - a*(uD*uD-1.);
  if(disc<0.) return false;
  float t = (uD - sqrt(disc))/a; p = vec3(q*t, uD-t); return true;
}
vec2 toUv(vec3 w){ return vec2(atan(w.y,w.x)/(2.*PI)+.5, .5-asin(clamp(w.z,-1.,1.))/PI); }
float lodOf(vec3 p, float width){ return log2(max(width/(2.*PI)*(uD-p.z)/uF/sqrt(max(p.z,.12)), 1e-4)); }
`;

export const GLOW = COMMON + `
void main(){
  vec3 p; if(!hit((gl_FragCoord.xy-uC)/uF, p)){ o=vec4(0,0,0,1); return; }
  vec3 w = uB*p;
  o = vec4(lights(w,toUv(w),max(0.,lodOf(p,float(textureSize(uLights,0).x)))),1);
}`;

export const BLUR = `#version 300 es
precision highp float; uniform sampler2D uT; uniform vec2 uStep, uSize; out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy/uSize; vec3 c = texture(uT,uv).rgb*.1964;
  c += (texture(uT,uv+uStep*1.41).rgb+texture(uT,uv-uStep*1.41).rgb)*.2969;
  c += (texture(uT,uv+uStep*3.29).rgb+texture(uT,uv-uStep*3.29).rgb)*.0945;
  c += (texture(uT,uv+uStep*5.18).rgb+texture(uT,uv-uStep*5.18).rgb)*.0104;
  o = vec4(c,1);
}`;

export const MAIN = COMMON + `
uniform sampler2D uLand, uGlow1, uGlow2; uniform vec2 uRes; uniform vec4 uPick; uniform float uPicked;
// 고른 나라가 이 점을 덮은 정도
float pickedAt(vec2 uv){
  vec2 t = uv*vec2(4096.,2048.)-.5, f = fract(t); ivec2 b = ivec2(floor(t)); float s = 0.;
  for(int j=0;j<2;j++) for(int i=0;i<2;i++){
    float id = floor(texelFetch(uIds,ivec2((b.x+i+4096)%4096, clamp(b.y+j,0,2047)),0).r*255.+.5);
    if(id>0. && any(equal(vec4(id),uPick))) s += (i==0?1.-f.x:f.x)*(j==0?1.-f.y:f.y);
  }
  return s;
}
void main(){
  vec2 q = (gl_FragCoord.xy-uC)/uF; float rim = 1./sqrt(uD*uD-1.), r = length(q)/rim;
  vec2 s = gl_FragCoord.xy/uRes;
  vec3 sky = vec3(.0006,.0010,.0022);
  // 대기: 왼쪽 위가 조금 더 밝다
  float side = .55 + .45*dot(normalize(q+1e-6), normalize(vec2(-.45,.9)));
  float out_ = max(r-1.,0.);
  vec3 air = vec3(.10,.27,.62)*(exp(-out_*48.)*.30 + exp(-out_*13.)*.055)*side;
  vec3 c = sky + air;
  vec3 p;
  if(hit(q,p)){
    vec3 w = uB*p; vec2 uv = toUv(w);
    // 화면에서 본 표면의 기울기
    float ndv = clamp((uD*p.z-1.)/length(vec3(-p.xy,uD-p.z)),0.,1.);
    float ll = lodOf(p,float(textureSize(uLand,0).x)), land = textureLod(uLand, uv, max(0.,ll)).r, edge = smoothstep(.06,.34,land);
    land = mix(land, .56, clamp(-ll*.45-.2,0.,.85)); // 그림보다 크게 확대하면 음영을 걷어 낸다
    float moon = .62 + .38*dot(p, normalize(vec3(-.5,.62,.6)));
    vec3 sea = mix(vec3(.0010,.0022,.0056), vec3(.0024,.0052,.0125), moon);
    vec3 ground = vec3(.0165,.0285,.0510)*(.30+land*1.15);
    c = mix(sea, ground*(.55+.6*moon), edge);
    if(uPicked>0.) c += vec3(.022,.060,.150)*pickedAt(uv)*uPicked;
    c *= mix(.45,1.,smoothstep(0.,.55,ndv));
    for(int k=0;k<4;k++) if(uWaveP[k].z>0.){
      float d = acos(clamp(dot(w,uWave[k].xyz),-1.,1.)) - uWave[k].w, wd = uWaveP[k].w;
      c += vec3(.16,.36,.70)*uWaveP[k].z*(exp(-d*d/(wd*wd*.10))*.20 + (d<0.? exp(d/(wd*2.2))*.06:0.));
    }
    c += vec3(.12,.33,.74)*side*(pow(1.-ndv,4.2)*.26 + pow(1.-ndv,12.)*.42);
    c += lights(w,uv,max(0.,lodOf(p,float(textureSize(uLights,0).x))-.35));
  }
  c += texture(uGlow1,s).rgb*.42 + texture(uGlow2,s).rgb*.50;
  c = 1.-exp(-c*1.25);
  c = pow(c, vec3(1./2.2)*1.06);
  o = vec4(c + (hash(gl_FragCoord.xy)-.5)/255., 1);
}`;

// 선: 선분마다 화면에서 일정한 굵기의 사각형을 그린다
export const LINE_V = `#version 300 es
precision highp float;
layout(location=0) in vec3 a; layout(location=1) in vec3 b; layout(location=2) in vec2 al;
uniform vec2 uC,uRes; uniform float uF,uD,uW; uniform mat3 uB; out float vA; out float vS;
vec3 pr(vec3 w){ vec3 p = w*uB; float s = uF/(uD-p.z); return vec3(uC+p.xy*s,p.z); }
void main(){
  vec3 A=pr(a),B=pr(b); vec2 d=B.xy-A.xy; float l=length(d); d = l>1e-4? d/l : vec2(1,0);
  bool e = gl_VertexID>1; float side = (gl_VertexID&1)==0?-1.:1.; vec3 P = e?B:A;
  float lim = 1./uD; vA = (e?al.y:al.x)*smoothstep(lim, lim+.32, P.z); vS = side*(uW*.5+.75);
  vec2 xy = P.xy + vec2(-d.y,d.x)*vS;
  gl_Position = min(A.z,B.z)<lim ? vec4(2,2,2,1) : vec4(xy/uRes*2.-1.,0,1);
}`;
export const LINE_F = `#version 300 es
precision highp float; in float vA; in float vS; uniform vec4 uColor; uniform float uW; out vec4 o;
void main(){ float a = clamp(uW*.5+.5-abs(vS),0.,1.); o = vec4(uColor.rgb,1)*(a*vA*uColor.a); }`;

// 작은 나라: 꺼져 있으면 모두 같은 희미한 고리, 켜지면 둥근 불빛. 고른 나라의 큰 고리도 여기서 그린다.
export const DOT_V = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
layout(location=0) in vec3 a; layout(location=1) in vec2 info; // 크기, 나라 번호
uniform vec2 uC,uRes; uniform float uF,uD,uPx,uDpr; uniform int uMode; uniform mat3 uB;
uniform sampler2D uState; uniform vec4 uWave[4], uWaveP[4];
out vec2 vP; out float vA; out float vR;
void main(){
  vec3 p = a*uB; float s = uF/(uD-p.z), lim = 1./uD, px = info.x*s*(uD-1.)/sqrt(uD*uD-1.);
  float lit = texelFetch(uState, ivec2(int(info.y),0),0).r;
  for(int k=0;k<4;k++) if(uWaveP[k].x==info.y) lit = max(lit, uWaveP[k].y*smoothstep(0.,uWaveP[k].w*2.,uWave[k].w)*(1.+.8*uWaveP[k].z));
  vA = smoothstep(lim,lim+.3,p.z);
  if(uMode==0){ vR = 3.*uDpr; vA *= (1.-smoothstep(uPx*.75,uPx,px))*(1.-min(1.,lit*8.)); }
  else if(uMode==1){ vR = clamp(px*.9, 11.*uDpr, 30.*uDpr); vA *= lit*(1.-smoothstep(14.*uDpr,44.*uDpr,px)); }
  else { vR = 13.*uDpr; vA *= 1.-smoothstep(16.*uDpr,26.*uDpr,px); }
  vP = vec2((gl_VertexID&1)==0?-1.:1., gl_VertexID>1?1.:-1.)*(vR*(uMode==1?2.2:1.)+2.);
  gl_Position = vA<=0. ? vec4(2,2,2,1) : vec4((uC+p.xy*s+vP)/uRes*2.-1.,0,1);
}`;
export const DOT_F = `#version 300 es
precision highp float; precision highp int; in vec2 vP; in float vA; in float vR; uniform vec4 uColor; uniform int uMode; uniform float uDpr; out vec4 o;
void main(){
  float r = length(vP), w = (uMode==2?.9:.55)*uDpr;
  if(uMode==1){ float q=r/vR; o = vec4((vec3(1.,.55,.2)*exp(-q*q*2.2)*.55 + vec3(1.,.88,.68)*exp(-q*q*16.))*vA*smoothstep(2.2,1.6,q),1); return; }
  float a = clamp(w+.5-abs(r-vR+w),0.,1.) + (uMode==0? .22*clamp(vR-r,0.,1.) : .30*exp(-abs(r-vR)/(2.4*uDpr)));
  o = vec4(uColor.rgb,1)*(a*vA*uColor.a);
}`;
