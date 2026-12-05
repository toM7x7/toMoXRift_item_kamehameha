import {AdditiveBlending,AddEquation,Color,CustomBlending,OneMinusSrcAlphaFactor,ZeroFactor,type Material} from 'three'

/** The original ki colours (light blue). Every glowing part is drawn from these five tones plus the cool core tint. */
export const PALETTE={white:'#ffffff',pale:'#c4fbff',cyan:'#2ee8ff',azure:'#2a9dff',deep:'#1a45e6'}
const CORE_COOL='#8ff0ff'

export type Role='white'|'pale'|'cyan'|'azure'|'deep'|'core'
export type Palette=Readonly<Record<Role,Color>>&{readonly key:string;/** black ki: the body layers darken what is behind them */readonly dark:boolean}

/**
 * Colourless avatars (white / grey / silver / black) travel as hue values past 359, so the message stays one number
 * and older clients (which accept 0..359 only) keep drawing their light blue.
 */
export const TONE={white:360,silver:361,black:362} as const
export const isKiColor=(c:unknown):c is number=>Number.isInteger(c)&&(c as number)>=0&&(c as number)<=TONE.black

const fromHex=(key:string,p:Record<Exclude<Role,'core'>,string>,core:string,dark=false):Palette=>Object.freeze({key,dark,white:new Color(p.white),pale:new Color(p.pale),cyan:new Color(p.cyan),azure:new Color(p.azure),deep:new Color(p.deep),core:new Color(core)})
export const DEFAULT_PALETTE=fromHex('default',PALETTE,CORE_COOL)

/** HSV (h in degrees, s / v 0..1) → sRGB hex. */
function hsvHex(h:number,s:number,v:number){
 h=((h%360)+360)%360
 const c=v*s,x=c*(1-Math.abs((h/60)%2-1)),m=v-c
 const [r,g,b]=h<60?[c,x,0]:h<120?[x,c,0]:h<180?[0,c,x]:h<240?[0,x,c]:h<300?[x,0,c]:[c,0,x]
 return '#'+[r,g,b].map(k=>Math.round((k+m)*255).toString(16).padStart(2,'0')).join('')
}

// White: everything near white (a bright, clean glow). Silver: cool greys round a white core (metal sheen).
// Black: the body layers darken (see createPaletteSlots.dark); what still adds light (sparks, arcs, rims) is pale silver.
const TONES:Record<number,Palette>={
 [TONE.white]:fromHex('white',{white:'#ffffff',pale:'#ffffff',cyan:'#eef3fb',azure:'#d2d9e6',deep:'#8d97aa'},'#ffffff'),
 [TONE.silver]:fromHex('silver',{white:'#ffffff',pale:'#d6e0ee',cyan:'#93a6c2',azure:'#56688a',deep:'#2a3650'},'#e4ebf5'),
 // Black: the halos and outer glow stay additive in a dim violet grey, so the dark body still has an edge on a dark sky.
 [TONE.black]:fromHex('black',{white:'#f2f0fa',pale:'#8a84aa',cyan:'#b4b0cc',azure:'#5a5480',deep:'#6a5ea6'},'#000000',true),
}
const cache=new Map<number,Palette>()
/**
 * The five glow tones for a hue (degrees): the same saturation / brightness steps as the original light blue, the hue
 * moved. The deeper tones lean a little further round the wheel (as the original's azure and deep lean toward blue).
 * null → the original light blue.
 */
export function paletteForHue(hue:number|null|undefined):Palette{
 if(typeof hue!=='number'||!Number.isFinite(hue))return DEFAULT_PALETTE
 if(TONES[hue])return TONES[hue]
 const h=Math.round(((hue%360)+360)%360)
 let p=cache.get(h)
 if(!p){
  // Orange / yellow are bright by nature and wash to white where the layers stack: more saturated, a little darker.
  const warm=h>=20&&h<=80
  p=fromHex('h'+h,{white:'#ffffff',pale:hsvHex(h,warm?.4:.23,1),cyan:hsvHex(h,warm?.96:.82,warm?.92:1),azure:hsvHex(h+10,warm?.95:.84,warm?.9:1),deep:hsvHex(h+18,.89,warm?.8:.9)},hsvHex(h,warm?.6:.44,1))
  cache.set(h,p)
 }
 return p
}

/**
 * Colour uniforms of one visual, by role, so the visual can switch palette (a copy per uniform, only when it changes).
 * col(role) makes a uniform starting in the default palette.
 */
export function createPaletteSlots(){
 const slots:{role:Role;u:{value:Color}}[]=[]
 const bodies:Material[]=[]
 let key=DEFAULT_PALETTE.key
 return {
  col(role:Role){const u={value:DEFAULT_PALETTE[role].clone()};slots.push({role,u});return u},
  /**
   * A body layer: in a black palette it darkens what is behind it by its alpha (dst × (1 − a)) instead of adding
   * light. Blending is GL state only (these materials are transparent), so no shader is rebuilt.
   */
  dark<M extends Material>(m:M){m.blendEquation=AddEquation;m.blendSrc=ZeroFactor;m.blendDst=OneMinusSrcAlphaFactor;bodies.push(m);return m},
  set(p:Palette){if(p.key===key)return false;key=p.key;for(const s of slots)s.u.value.copy(p[s.role]);for(const m of bodies)m.blending=p.dark?CustomBlending:AdditiveBlending;return true},
  get key(){return key},
 }
}
export type PaletteSlots=ReturnType<typeof createPaletteSlots>
