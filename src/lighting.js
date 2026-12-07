import * as T from "three";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";

// Height fog for every fogged material. Three's fog chunks only know view
// depth; add a world-height varying so haze pools in the streets, thins
// with altitude and takes on the sodium glow of the city near the ground.
export function installHeightFog() {
  T.ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying float vFogHeight;
#endif`;
  T.ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  // Back from view space to world height; mvPosition exists in every
  // material's vertex shader (sprites and points included).
  vFogHeight = ( transpose( mat3( viewMatrix ) ) * mvPosition.xyz + cameraPosition ).y;
#endif`;
  T.ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying float vFogHeight;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif`;
  T.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  // Ground haze fades out over ~140 m; a third of the density persists at
  // altitude so distant towers still soften into the sky.
  float fogHeightFactor = mix( 0.34, 1.0, exp( - max( vFogHeight, 0.0 ) / 140.0 ) );
  #ifdef FOG_EXP2
    float fogDensityH = fogDensity * fogHeightFactor;
    float fogFactor = 1.0 - exp( - fogDensityH * fogDensityH * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth ) * fogHeightFactor;
  #endif
  vec3 fogTint = mix( fogColor, fogColor * vec3( 1.4, 1.15, 0.75 ), fogHeightFactor * 0.65 );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogTint, fogFactor );
#endif`;
}

// Procedural windows in world-space metres, so a 40 m tower and a 180 m tower
// share the same floor height, with structured occupancy: whole dark floors,
// lit stairwell columns, warm retail at street level, three colour
// temperatures. Distant facades fade to an even glow to avoid shimmer.
// keepMap leaves the material's own texture (e.g. brick) under the windows.
export function installWindowShader(material, { keepMap = false } = {}) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
  varying vec3 vWinPos;
  varying vec3 vWinNormal;
  varying float vWinSeed;`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
  mat4 winModel = modelMatrix;
  #ifdef USE_INSTANCING
    winModel = modelMatrix * instanceMatrix;
  #endif
  vWinPos = ( winModel * vec4( position, 1.0 ) ).xyz;
  vWinNormal = normalize( mat3( winModel ) * normal );
  vWinSeed = fract( sin( dot( winModel[3].xz, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
  varying vec3 vWinPos;
  varying vec3 vWinNormal;
  varying float vWinSeed;
  float winHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
  // Returns window mask in .x, lit amount in .y, colour in .zw is unused; colour via out param.
  vec2 windowAt( out vec3 colour ) {
    vec3 n = abs( vWinNormal );
    colour = vec3( 0.0 );
    if ( n.y > 0.6 ) return vec2( 0.0 );
    vec2 fp = n.x > n.z ? vec2( vWinPos.z, vWinPos.y ) : vec2( vWinPos.x, vWinPos.y );
    vec2 pitch = vec2( 4.4, 3.6 );
    vec2 id = floor( fp / pitch );
    vec2 f = fract( fp / pitch );
    vec2 aa = max(fwidth(fp / pitch), vec2(0.012));
    vec2 glass = smoothstep(vec2(0.24, 0.26) - aa, vec2(0.24, 0.26) + aa, f)
      * (1.0 - smoothstep(vec2(0.76, 0.80) - aa, vec2(0.76, 0.80) + aa, f));
    float win = glass.x * glass.y;
    float darkFloor = step( 0.64, winHash( vec2( id.y, vWinSeed * 17.0 ) ) );
    float stair = step( 0.93, winHash( vec2( id.x, vWinSeed * 31.0 ) ) );
    float occupied = step( 0.63, winHash( id + vWinSeed * 53.0 ) );
    float lit = max( stair, occupied * ( 1.0 - darkFloor ) );
    float ground = step( fp.y, 4.5 );
    lit = mix( lit, step( 0.25, winHash( vec2( id.x, vWinSeed ) ) ), ground );
    float temp = winHash( id * 0.37 + vWinSeed );
    colour = temp < 0.62 ? vec3( 1.0, 0.74, 0.42 ) : temp < 0.88 ? vec3( 0.70, 0.82, 1.0 ) : vec3( 1.0, 0.56, 0.24 );
    // 1989 Gotham: almost all windows are warm amber — blue windows are rare
    // (the film's palette is sodium-vapor, not cool office lighting).
    colour = temp < 0.78 ? vec3( 1.0, 0.78, 0.44 ) : temp < 0.92 ? vec3( 1.0, 0.62, 0.28 ) : vec3( 0.85, 0.70, 0.50 );
    colour = mix( colour, vec3( 1.0, 0.64, 0.30 ), ground );
    // Vary interior intensity and suggest blinds rather than identical white slots.
    lit *= mix(0.38, 0.85, winHash(id + vWinSeed * 91.0));
    lit *= mix(0.65, 1.0, smoothstep(0.38, 0.62, f.y));
    float dist = length( vWinPos - cameraPosition );
    float far = smoothstep( 500.0, 1700.0, dist );
    win = mix( win, 0.30, far );
    lit = mix( lit, 0.23, far );
    return vec2( win, lit );
  }`,
      )
      .replace(
        "#include <map_fragment>",
        /* glsl */ `${keepMap ? "#include <map_fragment>" : ""}
  vec3 winColour;
  vec2 winInfo = windowAt( winColour );
  // Window glass is darker than masonry in the diffuse.
  diffuseColor.rgb *= mix( 1.0, 0.64, winInfo.x );`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `totalEmissiveRadiance = winColour * winInfo.x * winInfo.y * emissive.r * 1.0;`,
      );
  };
}

// Final grade before tone mapping: 1989 Batman film look — deep blue-green
// shadows, warm amber highlights, heavy vignette, subtle film grain, and
// a slight desaturation that makes the sodium-vapor lights pop.
export function createGradePass() {
  return new ShaderPass({
    uniforms: { tDiffuse: { value: null }, time: { value: 0 }, strength: { value: 1 } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
    fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse; uniform float time; uniform float strength; varying vec2 vUv;
float grain( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) + time ) * 43758.5453 ); }
float rain( vec2 p, float t ) {
  p.x += sin( p.y * 0.1 + t ) * 0.5;
  return smoothstep( 0.97, 1.0, fract( sin( dot( floor( p * vec2( 1.0, 3.0 ) ), vec2( 12.9898, 78.233 ) ) + t * 2.0 ) * 43758.5453 ) );
}
void main() {
  vec2 d = vUv - 0.5;
  float r2 = dot( d, d );
  // 1989 chromatic aberration — more pronounced at edges
  vec2 ca = d * r2 * 0.003 * strength;
  vec3 c;
  c.r = texture2D( tDiffuse, vUv + ca ).r;
  c.g = texture2D( tDiffuse, vUv ).g;
  c.b = texture2D( tDiffuse, vUv - ca ).b;
  float lum = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  // 1989 palette: shadows toward cold blue-green (the Gotham smog),
  // highlights toward warm amber (sodium-vapor streetlights).
  vec3 shadows = vec3( 0.78, 0.92, 1.08 ), highs = vec3( 1.12, 0.96, 0.72 );
  c *= mix( shadows, highs, smoothstep( 0.0, 0.5, lum ) );
  // Heavy vignette — the 1989 film is all about the centre of attention
  c *= 1.0 - smoothstep( 0.15, 0.7, r2 ) * 0.65 * strength;
  // Subtle film grain — 35mm feel, not digital noise
  c += ( grain( vUv * 1200.0 ) - 0.5 ) * 0.006 * strength;
  // Rain streaks on the lens — Gotham's perpetual rain
  float streak = rain( vUv * vec2( 80.0, 200.0 ), time * 1.5 );
  c += vec3( 0.04, 0.045, 0.055 ) * streak * strength;
  // Slight desaturation in the midtones to make amber lights pop
  float desat = 0.88 + 0.12 * smoothstep( 0.3, 0.7, lum );
  c = mix( vec3( lum ), c, desat );
  gl_FragColor = vec4( max( c, 0.0 ), 1.0 );
}`,
  });
}
