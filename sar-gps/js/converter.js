(function(){
'use strict';
const D2R = Math.PI/180, R2D = 180/Math.PI;
const $ = s => document.querySelector(s);

/* ------------------------------------------------------------------ datums */
// t = translation (m) from the local datum to WGS84:  X_wgs84 = X_local + t
const DATUMS = {
  WGS84:   {label:'WGS84 / Hartebeesthoek94 (GPS, phones, current maps)', a:6378137,     f:1/298.257223563,  t:[0,0,0]},
  CAPE:    {label:'Cape Datum (old 1:50 000 maps)',                       a:6378249.145, f:1/293.4663077,     t:[-136,-108,-292]},
  ARC1950: {label:'Arc 1950 (ZW, BW, MZ, LS, SZ…)',                       a:6378249.145, f:1/293.4663077,     t:[-143,-90,-294]}
};

function toEcef(lat, lon, e){
  const e2 = e.f*(2-e.f), p = lat*D2R, l = lon*D2R;
  const N = e.a/Math.sqrt(1 - e2*Math.sin(p)**2);
  return [N*Math.cos(p)*Math.cos(l), N*Math.cos(p)*Math.sin(l), N*(1-e2)*Math.sin(p)];
}
function fromEcef(x, y, z, e){
  const e2 = e.f*(2-e.f), p = Math.hypot(x, y);
  let lat = Math.atan2(z, p*(1-e2));
  for(let i=0;i<10;i++){
    const N = e.a/Math.sqrt(1 - e2*Math.sin(lat)**2);
    const h = p/Math.cos(lat) - N;
    lat = Math.atan2(z, p*(1 - e2*N/(N+h)));
  }
  return [lat*R2D, Math.atan2(y, x)*R2D];
}
function convertDatum(lat, lon, from, to){
  if(from === to) return [lat, lon];
  const F = DATUMS[from], T = DATUMS[to];
  let [x,y,z] = toEcef(lat, lon, F);
  x += F.t[0]-T.t[0]; y += F.t[1]-T.t[1]; z += F.t[2]-T.t[2];
  return fromEcef(x, y, z, T);
}

/* ------------------------------------------------- transverse mercator (Krüger) */
const tmCache = new Map();
function tmParams(e){
  const key = e.a+'/'+e.f;
  if(tmCache.has(key)) return tmCache.get(key);
  const f = e.f, n = f/(2-f), n2=n*n, n3=n2*n, n4=n2*n2;
  const p = {
    e: Math.sqrt(f*(2-f)),
    A: e.a/(1+n)*(1 + n2/4 + n4/64),
    al: [0, n/2 - 2*n2/3 + 5*n3/16 + 41*n4/180, 13*n2/48 - 3*n3/5 + 557*n4/1440, 61*n3/240 - 103*n4/140, 49561*n4/161280],
    be: [0, n/2 - 2*n2/3 + 37*n3/96 - n4/360, n2/48 + n3/15 - 437*n4/1440, 17*n3/480 - 37*n4/840, 4397*n4/161280]
  };
  tmCache.set(key, p); return p;
}
function tmForward(lat, lon, ell, lon0, k0, FE, FN){
  const P = tmParams(ell), e = P.e;
  const phi = lat*D2R;
  let lam = (lon - lon0)*D2R;
  while(lam > Math.PI) lam -= 2*Math.PI;
  while(lam < -Math.PI) lam += 2*Math.PI;
  const tau = Math.tan(phi);
  const sig = Math.sinh(e*Math.atanh(e*tau/Math.sqrt(1+tau*tau)));
  const taup = tau*Math.sqrt(1+sig*sig) - sig*Math.sqrt(1+tau*tau);
  const xip = Math.atan2(taup, Math.cos(lam));
  const etap = Math.asinh(Math.sin(lam)/Math.hypot(taup, Math.cos(lam)));
  let xi = xip, eta = etap;
  for(let j=1;j<=4;j++){
    xi  += P.al[j]*Math.sin(2*j*xip)*Math.cosh(2*j*etap);
    eta += P.al[j]*Math.cos(2*j*xip)*Math.sinh(2*j*etap);
  }
  return {E: FE + k0*P.A*eta, N: FN + k0*P.A*xi};
}
function tmInverse(E, N, ell, lon0, k0, FE, FN){
  const P = tmParams(ell), e = P.e;
  const eta = (E-FE)/(k0*P.A), xi = (N-FN)/(k0*P.A);
  let xip = xi, etap = eta;
  for(let j=1;j<=4;j++){
    xip  -= P.be[j]*Math.sin(2*j*xi)*Math.cosh(2*j*eta);
    etap -= P.be[j]*Math.cos(2*j*xi)*Math.sinh(2*j*eta);
  }
  const sh = Math.sinh(etap);
  const taup = Math.sin(xip)/Math.hypot(sh, Math.cos(xip));
  let tau = taup;
  for(let i=0;i<10;i++){
    const sig = Math.sinh(e*Math.atanh(e*tau/Math.sqrt(1+tau*tau)));
    const taupi = tau*Math.sqrt(1+sig*sig) - sig*Math.sqrt(1+tau*tau);
    const d = (taup - taupi)/Math.sqrt(1+taupi*taupi) * (1 + (1-e*e)*tau*tau)/((1-e*e)*Math.sqrt(1+tau*tau));
    tau += d;
    if(Math.abs(d) < 1e-13) break;
  }
  return [Math.atan(tau)*R2D, lon0 + Math.atan2(sh, Math.cos(xip))*R2D];
}

/* --------------------------------------------------------------------- UTM */
const BANDS = 'CDEFGHJKLMNPQRSTUVWX';
function utmZoneFor(lon){ return Math.min(60, Math.max(1, Math.floor((lon+180)/6)+1)); }
function bandFor(lat){
  if(lat < -80 || lat > 84) return null;
  return BANDS.charAt(Math.min(19, Math.floor((lat+80)/8)));
}
function toUTM(lat, lon, ell, forceZone){
  const band = bandFor(lat);
  if(!band) return null;
  const zone = forceZone || utmZoneFor(lon);
  const lon0 = (zone-1)*6 - 180 + 3;
  const south = lat < 0;
  const r = tmForward(lat, lon, ell, lon0, 0.9996, 500000, south ? 1e7 : 0);
  return {zone, band, E:r.E, N:r.N, south};
}
function fromUTM(zone, E, N, south, ell){
  const lon0 = (zone-1)*6 - 180 + 3;
  return tmInverse(E, N, ell, lon0, 0.9996, 500000, south ? 1e7 : 0);
}

/* -------------------------------------------------------------------- MGRS */
const MGRS_COL = ['ABCDEFGH','JKLMNPQR','STUVWXYZ'];
const MGRS_ROW = 'ABCDEFGHJKLMNPQRSTUV';
function toMGRS(u, digits){
  const colL = MGRS_COL[(u.zone-1)%3].charAt(Math.floor(u.E/100000)-1);
  const rowL = MGRS_ROW.charAt((Math.floor(u.N/100000) + (u.zone%2===0 ? 5 : 0)) % 20);
  if(!colL) return null;
  const e = String(Math.floor(u.E) % 100000).padStart(5,'0').slice(0, digits);
  const n = String(Math.floor(u.N) % 100000).padStart(5,'0').slice(0, digits);
  return `${pad(u.zone,2)}${u.band} ${colL}${rowL} ${e} ${n}`.trim();
}
function fromMGRS(zone, band, colL, rowL, digs, ell){
  const colSet = MGRS_COL[(zone-1)%3];
  const ci = colSet.indexOf(colL);
  if(ci < 0) throw new ParseError(`Column letter ${colL} isn't valid in zone ${zone} (valid: ${colSet[0]}–${colSet[7]}).`);
  const ri = (MGRS_ROW.indexOf(rowL) - (zone%2===0 ? 5 : 0) + 20) % 20;
  const half = digs.length/2, scale = Math.pow(10, 5-half);
  const e = (ci+1)*100000 + (half ? parseInt(digs.slice(0,half),10) : 0)*scale + scale/2;
  const nBase = ri*100000 + (half ? parseInt(digs.slice(half),10) : 0)*scale + scale/2;
  const south = BANDS.indexOf(band) < 10;
  const bi = BANDS.indexOf(band), lo = -80 + 8*bi, hi = bi === 19 ? 84 : lo + 8;
  const cell = Math.pow(10, 5-half);
  const tolDeg = cell*0.75/111000 + 0.0003;          // the square's centre may sit a little outside the band when the square is big
  let best = null;
  for(let k=0;k<=5;k++){
    const N = nBase + 2000000*k;
    if(N > (south ? 10000000 : 9400000)) break;
    const ll = fromUTM(zone, e, N, south, ell);
    const miss = ll[0] < lo ? lo-ll[0] : ll[0] > hi ? ll[0]-hi : 0;
    if(!best || miss < best.miss) best = {miss, ll};
  }
  if(!best || best.miss > tolDeg) throw new ParseError('That MGRS reference is not inside its latitude band — check the band letter and the two grid letters.');
  return best.ll;
}

/* ---------------------------------------------------------------- SA Lo grid */
function loZoneFor(lon){ return 2*Math.floor(lon/2)+1; }
function toLo(lat, lon, ell, forceZone){
  const cm = forceZone || loZoneFor(lon);
  const r = tmForward(lat, lon, ell, cm, 1, 0, 0);
  return {cm, Y: -r.E, X: -r.N};   // Y westing, X southing
}
function fromLo(cm, Y, X, ell){ return tmInverse(-Y, -X, ell, cm, 1, 0, 0); }

/* --------------------------------------------------------- Plus Codes (OLC) */
const OLC = '23456789CFGHJMPQRVWX';
function plusEncode(lat, lon){            // 11-digit code
  lat = Math.min(90, Math.max(-90, lat));
  lon = ((lon+180)%360+360)%360 - 180;
  if(lat >= 90) lat = 90 - 0.000025;
  let latV = Math.floor(Math.round((lat+90)*25000000*1e6)/1e6);
  let lonV = Math.floor(Math.round((lon+180)*8192000*1e6)/1e6);
  let code = '';
  for(let i=0;i<5;i++){
    code = OLC.charAt((latV%5)*4 + (lonV%4)) + code;
    latV = Math.floor(latV/5); lonV = Math.floor(lonV/4);
  }
  for(let i=0;i<5;i++){
    code = OLC.charAt(lonV%20) + code;
    code = OLC.charAt(latV%20) + code;
    latV = Math.floor(latV/20); lonV = Math.floor(lonV/20);
  }
  code = code.slice(0, 11);               // 10 pair digits + 1 grid digit (~3 m)
  return code.slice(0,8) + '+' + code.slice(8);
}
function plusDecode(code){
  const c = code.replace('+','').toUpperCase();
  let lat = -90, lon = -180, res = 20;
  const pairs = Math.min(c.length, 10);
  for(let i=0;i<pairs;i+=2){
    lat += OLC.indexOf(c[i])*res;
    lon += OLC.indexOf(c[i+1])*res;
    if(i < pairs-2) res /= 20;
  }
  let latSize = res, lonSize = res;
  if(c.length > 10){
    latSize = res/5; lonSize = res/4;
    const idx = OLC.indexOf(c[10]);
    lat += Math.floor(idx/4)*latSize;
    lon += (idx%4)*lonSize;
  }
  return [lat + latSize/2, lon + lonSize/2];
}

/* ------------------------------------------------------------ text formatting */
const pad = (n,w) => String(n).padStart(w,'0');
const clean = v => Math.abs(v) < 5e-7 ? 0 : v;
function fmtDD(lat, lon, dp=6){ return `${clean(lat).toFixed(dp)}, ${clean(lon).toFixed(dp)}`; }
function ddm(v){
  const t = Math.round(Math.abs(v)*60*1000);
  return {d: Math.floor(t/60000), m: (t%60000)/1000};
}
function fmtDDM(lat, lon){
  const a = ddm(lat), o = ddm(lon);
  return `${lat<0?'S':'N'} ${pad(a.d,2)}° ${a.m.toFixed(3).padStart(6,'0')}'  ${lon<0?'W':'E'} ${pad(o.d,3)}° ${o.m.toFixed(3).padStart(6,'0')}'`;
}
function dms(v){
  const t = Math.round(Math.abs(v)*3600*10);
  return {d: Math.floor(t/36000), m: Math.floor((t%36000)/600), s: (t%600)/10};
}
function fmtDMS(lat, lon){
  const a = dms(lat), o = dms(lon);
  return `${a.d}°${pad(a.m,2)}'${a.s.toFixed(1).padStart(4,'0')}"${lat<0?'S':'N'} ${o.d}°${pad(o.m,2)}'${o.s.toFixed(1).padStart(4,'0')}"${lon<0?'W':'E'}`;
}
const grp = (n, dp) => n.toFixed(dp);

/* ---------------------------------------------------------- output formats */
// ctx: {latW, lonW, lat, lon, ell, utmZone, loZone, mgrsDp}
const FORMATS = {
  dd:   {title:'Decimal degrees',               fn: c => fmtDD(c.lat, c.lon)},
  ddm:  {title:'Degrees + decimal minutes',     fn: c => fmtDDM(c.lat, c.lon), tag:'Garmin default'},
  dms:  {title:'Degrees, minutes, seconds',     fn: c => fmtDMS(c.lat, c.lon)},
  utm:  {title:'UTM', fn: c => {
    const u = toUTM(c.lat, c.lon, c.ell, c.utmZone);
    return u ? `${u.zone}${u.band} ${Math.round(u.E)} ${Math.round(u.N)}` : null;
  }},
  mgrs: {title:'MGRS', fn: c => {
    const u = toUTM(c.lat, c.lon, c.ell, c.utmZone);
    return u ? toMGRS(u, c.mgrsDp) : null;
  }},
  lo:   {title:'SA Lo grid (Y, X)', fn: c => {
    const l = toLo(c.lat, c.lon, c.ell, c.loZone);
    return `Lo${l.cm}  Y ${grp(l.Y,1)}  X ${grp(l.X,1)}`;
  }},
  plus: {title:'Plus Code (Google Maps)', fn: c => plusEncode(c.latW, c.lonW), tag:'always WGS84'}
};

/* -------------------------------------------------------------- input parsing */
class ParseError extends Error {}
const NUM = '[-+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';

function normalise(s){
  return s.trim()
    .replace(/[−–—]/g, '-')
    .replace(/[°º˚ᵒ]/g, ' ')
    .replace(/[′’‘´`]/g, "'")
    .replace(/[″”“]/g, '"')
    .replace(/''/g, '"')
    .toUpperCase();
}

function groupValue(g, hemi, label){
  if(g.length < 1 || g.length > 3) throw new ParseError(`Couldn't read the ${label} part.`);
  for(let i=0;i<g.length-1;i++) if(g[i].v % 1 !== 0) throw new ParseError(`In ${label}, only the last number can have decimals (degrees and minutes must be whole numbers).`);
  const d = Math.abs(g[0].v), m = g[1] ? g[1].v : 0, s = g[2] ? g[2].v : 0;
  if(m < 0 || s < 0) throw new ParseError('Minutes and seconds can’t be negative.');
  if(m >= 60 || s >= 60) throw new ParseError(`Minutes/seconds must be under 60 (${label}).`);
  let v = d + m/60 + s/3600;
  const neg = hemi ? (hemi === 'S' || hemi === 'W') : g[0].neg;
  return neg ? -v : v;
}
const FMT_NAMES = {1:'Decimal degrees', 2:'Degrees + decimal minutes', 3:'Degrees, minutes, seconds'};

function parseGeographic(text, opts){
  let s = text;
  s = s.replace(/\b(NORTH)\b/g,'N').replace(/\b(SOUTH)\b/g,'S').replace(/\b(EAST)\b/g,'E').replace(/\b(WEST)\b/g,'W');
  // decimal commas: "-33,9628 18,4241"
  if(!/\./.test(s)){
    const commas = (s.match(/\d,\d/g)||[]).length;
    if(commas >= 2 || (commas === 1 && /\d,\d+\s+[-+]?\d/.test(s) && !/\d,\d+\s*[,;]/.test(s) && (s.match(/,/g)||[]).length === 1 && /^\s*[-+]?\d+,\d+\s+[-+]?\d+(,\d+)?\s*$/.test(s))){
      s = s.replace(/(\d),(\d)/g, '$1.$2');
    }
  }
  const notes = [];

  // compact: 335746S 0182435E  /  3357.768S 01824.588E
  let m = s.match(/^\s*([NS])?\s*(\d{4,6}(?:\.\d+)?)\s*([NS])?[\s,;\/]+([EW])?\s*(\d{5,7}(?:\.\d+)?)\s*([EW])?\s*$/);
  if(m && (m[1]||m[3]) && (m[4]||m[6])){
    const la = m[2], lo = m[5];
    const li = la.split('.')[0].length, oi = lo.split('.')[0].length;
    if((li === 4 || li === 6) && (oi === 5 || oi === 7)){
      const mk = (str, degLen) => {
        const g = [{v:+str.slice(0,degLen), neg:false}, {v:+str.slice(degLen, degLen+2), neg:false}];
        if(str.split('.')[0].length > degLen+2) g.push({v:+str.slice(degLen+2), neg:false});
        else g[1] = {v:+str.slice(degLen), neg:false};
        return g;
      };
      const gl = mk(la, 2), go = mk(lo, 3);
      return {lat: groupValue(gl, m[1]||m[3], 'latitude'), lon: groupValue(go, m[4]||m[6], 'longitude'),
              format: FMT_NAMES[gl.length], notes};
    }
  }

  // (no regex look-behind: iPhones older than iOS 16.4 don't support it)
  const re = new RegExp(`([NSEW])(?![A-Z])|(${NUM})`, 'g');
  const toks = [];
  let rest = s.replace(/["']/g, ' ');
  rest = rest.replace(re, (all, h, n, offset, str) => {
    if(h){
      if(offset > 0 && /[A-Z]/.test(str.charAt(offset-1))) return all;     // part of a longer word, not a hemisphere letter
      toks.push({h});
    } else toks.push({v: parseFloat(n), neg: n.trim().startsWith('-'), plus: n.trim().startsWith('+')});
    return ' ';
  });
  rest = rest.replace(/\b(LATITUDE|LONGITUDE|LAT|LON|LNG|LONG|DEG|MIN|SEC|LL)\b/g,' ').replace(/[\s,;:\/|()=]+/g,'');
  if(rest) throw new ParseError(`Didn't recognise “${rest.slice(0,12)}” in that.`);
  if(!toks.length) throw new ParseError('No numbers found.');

  const hemis = toks.filter(t => t.h);
  let latG, lonG, latH = null, lonH = null;
  if(hemis.length === 0){
    if(toks.length % 2 || toks.length > 6) throw new ParseError('Expected a latitude and a longitude (2, 4 or 6 numbers) — or add N/S and E/W letters.');
    const half = toks.length/2;
    latG = toks.slice(0, half); lonG = toks.slice(half);
  } else if(hemis.length === 2){
    let g1, g2, h1, h2;
    if(toks[0].h){
      const i2 = toks.findIndex((t,i) => i>0 && t.h);
      h1 = toks[0].h; g1 = toks.slice(1, i2); h2 = toks[i2].h; g2 = toks.slice(i2+1);
    } else {
      const i1 = toks.findIndex(t => t.h);
      if(!toks[toks.length-1].h) throw new ParseError('Put the N/S/E/W letters consistently — all before or all after the numbers.');
      h1 = toks[i1].h; g1 = toks.slice(0, i1); h2 = toks[toks.length-1].h; g2 = toks.slice(i1+1, -1);
    }
    if(g1.some(t=>t.h) || g2.some(t=>t.h)) throw new ParseError('Too many N/S/E/W letters.');
    const isLat = h => h==='N' || h==='S';
    if(isLat(h1) === isLat(h2)) throw new ParseError('Need one of N/S and one of E/W.');
    if(isLat(h1)){ latG = g1; latH = h1; lonG = g2; lonH = h2; } else { latG = g2; latH = h2; lonG = g1; lonH = h1; }
  } else {
    throw new ParseError('Give both N/S and E/W letters, or neither.');
  }
  let lat = groupValue(latG, latH, 'latitude'), lon = groupValue(lonG, lonH, 'longitude');
  if(Math.abs(lat) > 90 && Math.abs(lon) <= 90 && !latH){
    [lat, lon] = [lon, lat];
    notes.push('First number was over 90, so it was read as longitude, latitude (swapped).');
  }
  if(Math.abs(lat) > 90) throw new ParseError('Latitude must be between −90 and 90.');
  if(Math.abs(lon) > 180) throw new ParseError('Longitude must be between −180 and 180.');
  if(!hemis.length && !latG[0].neg && !latG[0].plus && lat > 0 && opts.southDefault){
    lat = -lat;
    notes.push(`No N/S or minus sign given — latitude taken as <b>South</b>. (Change under “More options”.)`);
  }
  return {lat, lon, format: FMT_NAMES[latG.length], notes};
}

function parseInput(raw, opts){
  const text = raw.trim();
  if(!text) throw new ParseError('');
  const U = normalise(text);

  // what3words
  let m = text.match(/^\s*\/{0,3}\s*(\p{L}+)\.(\p{L}+)\.(\p{L}+)\s*$/u);
  if(m) return {kind:'w3w', words: `${m[1]}.${m[2]}.${m[3]}`.toLowerCase(), format:'what3words'};

  // Plus code
  m = U.match(/^([23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{0,7})(?:\s+\S.*)?$/);
  if(m){
    const code = m[1];
    if(code.indexOf('+') < 8)
      throw new ParseError('That’s a short Plus Code — it only works together with the town it came from. Use the full code instead (e.g. 4FRW3X8W+WR).');
    const [lat, lon] = plusDecode(code);
    return {kind:'ll', lat, lon, wgs84:true, format:'Plus Code', notes:[]};
  }

  // SA Lo grid
  m = U.match(/^LO\.?\s*(\d{2})\b[\s,;:]*(.*)$/);
  if(m){
    const cm = +m[1];
    if(cm < 11 || cm > 41 || cm%2 === 0) throw new ParseError('Lo zone must be an odd number (11 to 41) — it is the central meridian, e.g. Lo19 for 18°E–20°E.');
    const nums = [...m[2].matchAll(new RegExp(`([XY])?\\s*[:=]?\\s*(${NUM})`, 'g'))];
    if(nums.length !== 2) throw new ParseError('Lo grid needs two numbers: Y (westing) then X (southing).');
    let Y, X;
    if(nums[0][1] && nums[1][1] && nums[0][1] !== nums[1][1]){
      const [a,b] = nums[0][1]==='Y' ? [nums[0], nums[1]] : [nums[1], nums[0]];
      Y = parseFloat(a[2]); X = parseFloat(b[2]);
    } else { Y = parseFloat(nums[0][2]); X = parseFloat(nums[1][2]); }
    const notes = [];
    if(X < 0) notes.push('X is negative, which puts this north of the equator — Lo coordinates in South Africa have positive X.');
    return {kind:'grid', fn: ell => fromLo(cm, Y, X, ell), format:`SA Lo${cm} grid`, notes};
  }

  // MGRS
  m = U.match(/^(?:MGRS\s*)?(\d{1,2})\s*([C-HJ-NP-X])\s*([A-HJ-NP-Z])([A-HJ-NP-V])\s*((?:\d\s*)*)$/);
  if(m){
    const zone = +m[1], digs = m[5].replace(/\s+/g,'');
    if(zone < 1 || zone > 60) throw new ParseError('UTM zone must be 1–60.');
    if(digs.length % 2 || digs.length > 10) throw new ParseError('MGRS needs an even number of digits (0 to 10): half easting, half northing.');
    return {kind:'grid', fn: ell => fromMGRS(zone, m[2], m[3], m[4], digs, ell),
            format:`MGRS (${digs.length/2 ? digs.length+' digits' : '100 km square'})`, notes:[]};
  }

  // UTM, band letter
  m = U.match(new RegExp(`^(?:UTM\\s*)?(\\d{1,2})\\s*([C-HJ-NP-X])[\\s,;]+(?:E\\s*[:=]?\\s*)?(\\d+(?:\\.\\d+)?)\\s*(?:M\\s*)?(?:E)?[\\s,;]+(?:N\\s*[:=]?\\s*)?(\\d+(?:\\.\\d+)?)\\s*(?:M\\s*)?(?:N)?$`));
  let hemiWord = null;
  if(!m){
    m = U.match(new RegExp(`^(?:UTM\\s*)?(\\d{1,2})\\s*(NORTH|SOUTH)\\s+(\\d+(?:\\.\\d+)?)\\s*(?:M?E)?[\\s,;]+(\\d+(?:\\.\\d+)?)\\s*(?:M?N)?$`));
    if(m) hemiWord = m[2];
  }
  if(m){
    const zone = +m[1], E = +m[3], N = +m[4];
    if(zone < 1 || zone > 60) throw new ParseError('UTM zone must be 1–60.');
    const notes = [];
    let south, band = null;
    if(hemiWord) south = hemiWord === 'SOUTH';
    else {
      south = BANDS.indexOf(m[2]) < 10; band = m[2];
      if(m[2] === 'N' || m[2] === 'S'){
        // N and S are also latitude bands (0–8°N and 32–40°N). Does the northing fit that band, or did they mean the hemisphere?
        const fitsBand = m[2] === 'S' ? (N >= 3.4e6 && N <= 4.5e6) : (N <= 0.95e6);
        if(fitsBand) notes.push(`“${m[2]}” is read as a latitude <b>band</b> (northern hemisphere). If you meant the ${m[2]==='S'?'southern':'northern'} hemisphere, write “${m[2]==='S'?'south':'north'}” in full.`);
        else { south = m[2] === 'S'; band = null; notes.push(`“${m[2]}” can't be a latitude band with that northing, so it was read as the <b>${m[2]==='S'?'southern':'northern'} hemisphere</b>. Check this is what you meant.`); }
      }
    }
    if(E < 100000 || E > 900000) notes.push('Easting looks unusual (normally 100 000 – 900 000) — check for a typo.');
    if(N > 10000000) throw new ParseError('Northing can’t exceed 10 000 000.');
    return {kind:'grid', fn: ell => fromUTM(zone, E, N, south, ell), band,
            format:`UTM zone ${zone}${hemiWord ? ' ' + hemiWord.toLowerCase() : m[2]}`, notes};
  }

  const g = parseGeographic(U, opts);
  return {kind:'ll', lat:g.lat, lon:g.lon, format:g.format, notes:g.notes};
}

/* -------------------------------------------------- shared conversion helpers */
function readOpts(){
  const uz = parseInt($('#utmZone').value, 10);
  const lz = parseInt($('#loZone').value, 10);
  return {
    from: $('#dFrom').value, to: $('#dTo').value,
    mgrsDp: parseInt($('#mgrsDp').value, 10),
    utmZone: uz >= 1 && uz <= 60 ? uz : null,
    loZone: lz || null,
    southDefault: $('#southDefault').checked
  };
}
// returns {latW, lonW, format, notes}  (position in WGS84)
function toWGS84(parsed, opts){
  let lat, lon;
  const notes = (parsed.notes||[]).slice();
  if(parsed.kind === 'grid'){
    [lat, lon] = parsed.fn(DATUMS[opts.from]);
    if(!isFinite(lat) || !isFinite(lon)) throw new ParseError('Those grid numbers don’t give a valid position.');
    if(parsed.band && bandFor(lat) && bandFor(lat) !== parsed.band)
      notes.push(`You wrote latitude band <b>${parsed.band}</b>, but this position is in band <b>${bandFor(lat)}</b>. Check the band letter and the northing for a typing slip.`);
    [lat, lon] = convertDatum(lat, lon, opts.from, 'WGS84');
  } else if(parsed.wgs84){
    lat = parsed.lat; lon = parsed.lon;
    if(opts.from !== 'WGS84') notes.push('Plus Codes and what3words are always WGS84 — the input datum setting was ignored for this one.');
  } else {
    [lat, lon] = convertDatum(parsed.lat, parsed.lon, opts.from, 'WGS84');
  }
  if(lat > 0.5 || lat < -36 || lon < 8 || lon > 45)
    notes.push(`This position (${fmtDD(lat, lon, 4)}) is <b>outside southern Africa</b>. If that is not what you expect, check the hemisphere (N/S), the zone number and the band or grid letters.`);
  return {latW: lat, lonW: lon, format: parsed.format, notes};
}
function makeCtx(latW, lonW, opts){
  const [lat, lon] = convertDatum(latW, lonW, 'WGS84', opts.to);
  return {latW, lonW, lat, lon, ell: DATUMS[opts.to], utmZone: opts.utmZone, loZone: opts.loZone, mgrsDp: opts.mgrsDp};
}
function safeFormat(key, ctx){
  try{ return FORMATS[key].fn(ctx); }catch(e){ return null; }
}

/* ------------------------------------------------------------ what3words */
// No API: the free what3words plan can't convert, so we just open their own site.
const w3wUrl = path => 'https://what3words.com/' + encodeURIComponent(path).replace(/%2C/g, ',');

/* ---------------------------------------------------------------------- UI */
const state = {seq:0, last:null};
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function copyText(text, btn){
  const done = () => { const o = btn.textContent; btn.textContent = 'Copied ✓'; setTimeout(() => btn.textContent = o, 1200); };
  if(navigator.clipboard && window.isSecureContext){
    navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
  } else fallbackCopy(text, done);
}
function fallbackCopy(text, done){
  const t = document.createElement('textarea'); t.value = text; t.style.position='fixed'; t.style.opacity='0';
  document.body.appendChild(t); t.select();
  try{ document.execCommand('copy'); done(); }catch(e){}
  t.remove();
}
function download(name, mime, text){
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], {type: mime}));
  a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function card(title, value, {tag, note, links, noval}={}){
  const el = document.createElement('div'); el.className = 'card';
  el.innerHTML = `<div class="ct"><span>${esc(title)}</span>${tag?`<span class="tag">${esc(tag)}</span>`:''}</div>
    ${noval ? '' : `<div class="val${value?'':' na'}">${value?esc(value):'n/a'}</div>`}${note?`<div class="note">${note}</div>`:''}`;
  const foot = document.createElement('div'); foot.className = 'cardfoot';
  if(value){
    const b = document.createElement('button'); b.className='small'; b.textContent='Copy';
    b.onclick = () => copyText(value, b); foot.appendChild(b);
  }
  (links||[]).forEach(l => {
    const a = document.createElement(l.href ? 'a' : 'button');
    if(l.href){ a.href = l.href; a.target = '_blank'; a.rel = 'noopener'; a.className = 'linkbtn'; }
    else { a.className = 'small'; a.onclick = l.onclick; }
    a.textContent = l.text; foot.appendChild(a);
  });
  if(foot.children.length) el.appendChild(foot);
  el.dataset.title = title;
  return el;
}
function setStatus(html, kind='ok'){ $('#status').innerHTML = html ? `<div class="msg ${kind}">${html}</div>` : ''; }
function gpx(points){
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="SAR Coordinate Converter" xmlns="http://www.w3.org/2003/01/XMLSchema">\n`
    .replace('http://www.w3.org/2003/01/XMLSchema','http://www.topografix.com/GPX/1/1') +
    points.map(p => `  <wpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}"><name>${esc(p.name)}</name></wpt>\n`).join('') + '</gpx>\n';
}


/* ------------------------------------------------------------------ CalTopo */
// CalTopo imports and exports GPX, KML and GeoJSON (all WGS84).
// CalTopo can't be given a marker by link (a link only centres the map), so adding precise points
// = download a GPX and open CalTopo centred on them; the user then uses CalTopo's Import.
function calTopoAdd(g, filename){
  download(filename, 'application/gpx+xml', gpx(g));
  const lats = g.map(p => p.lat), lons = g.map(p => p.lon);
  const span = Math.max(Math.max(...lats) - Math.min(...lats), Math.max(...lons) - Math.min(...lons));
  const z = span > 0 ? Math.min(16, Math.max(4, Math.floor(Math.log2(937 / span)))) : 16;
  const url = `https://caltopo.com/map.html#ll=${((Math.max(...lats) + Math.min(...lats)) / 2).toFixed(5)},${((Math.max(...lons) + Math.min(...lons)) / 2).toFixed(5)}&z=${z}`;
  window.open(url, '_blank', 'noopener');
  return `Downloaded <b>${esc(filename)}</b> (${g.length} point${g.length===1?'':'s'}) and opened CalTopo. In CalTopo, use its <b>Import</b> function and choose that file to add ${g.length===1?'the point as a marker':'the points as markers'}.`;
}
function kml(points){
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>SAR Coordinate Converter</name>\n` +
    points.map(p => `  <Placemark><name>${esc(p.name)}</name>${p.desc ? `<description>${esc(p.desc)}</description>` : ''}<Point><coordinates>${p.lon.toFixed(7)},${p.lat.toFixed(7)},0</coordinates></Point></Placemark>\n`).join('') +
    '</Document></kml>\n';
}
function geojson(points){
  return JSON.stringify({type:'FeatureCollection', features: points.map(p => ({
    type:'Feature',
    properties:{title:p.name, name:p.name, description:p.desc || '', class:'Marker'},
    geometry:{type:'Point', coordinates:[+p.lon.toFixed(7), +p.lat.toFixed(7)]}
  }))}, null, 1);
}
// Read the points (only points) out of a GPX, KML or GeoJSON file's text -> [{name, lat, lon}]
function readWaypointFile(text, filename){
  const out = [];
  const t = text.trim();
  const add = (name, lat, lon) => { if(isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) out.push({name: String(name||'').trim(), lat, lon}); };
  if(t.startsWith('{') || t.startsWith('[')){
    const j = JSON.parse(t);
    const feats = j.type === 'FeatureCollection' ? j.features : j.type === 'Feature' ? [j] : [{type:'Feature', properties:{}, geometry:j}];
    (feats||[]).forEach(f => {
      const g = f && f.geometry; if(!g || g.type !== 'Point') return;
      const pr = f.properties || {};
      add(pr.title || pr.name || '', g.coordinates[1], g.coordinates[0]);
    });
  } else {
    const doc = new DOMParser().parseFromString(t, 'application/xml');
    if(doc.getElementsByTagName('parsererror').length) throw new Error('That file isn’t valid GPX, KML or GeoJSON.');
    [...doc.getElementsByTagName('wpt')].forEach(w => {
      const n = w.getElementsByTagName('name')[0];
      add(n ? n.textContent : '', parseFloat(w.getAttribute('lat')), parseFloat(w.getAttribute('lon')));
    });
    [...doc.getElementsByTagName('Placemark')].forEach(pm => {
      const c = pm.getElementsByTagName('Point')[0];
      const co = c && c.getElementsByTagName('coordinates')[0];
      if(!co) return;
      const [lon, lat] = co.textContent.trim().split(/[,\s]+/).map(parseFloat);
      const n = pm.getElementsByTagName('name')[0];
      add(n ? n.textContent : '', lat, lon);
    });
  }
  return out;
}
// A signed coordinate written with N/S/E/W letters, so it can never be mistaken for an unsigned (south-default) one.
const hemiDD = (lat, lon) => `${Math.abs(lat).toFixed(7)}${lat<0?'S':'N'} ${Math.abs(lon).toFixed(7)}${lon<0?'W':'E'}`;

/* ------------------------------------------------- keep what was typed (reloads, phone killing the tab) */
const DRAFT_KEY = 'sarDraft';
function readDraft(){ try{ return JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}'); }catch(e){ return {}; } }
function saveDraft(){
  try{
    const tab = [...document.querySelectorAll('.tabs button')].find(b => b.getAttribute('aria-selected') === 'true');
    localStorage.setItem(DRAFT_KEY, JSON.stringify({single: $('#in').value, batch: $('#batchIn').value, tab: tab ? tab.id : '', t: Date.now()}));
  }catch(e){ /* private mode / storage full: nothing to do */ }
}
// After a Clear, offer to bring the text back (a mis-tap while in a hurry shouldn't lose a radio call).
function offerUndo(statusEl, box, prev, redo){
  if(!prev.trim()) return;
  statusEl.innerHTML = '<div class="msg warn">Cleared. <button type="button" class="small undo">Undo</button></div>';
  statusEl.querySelector('.undo').onclick = () => { box.value = prev; statusEl.innerHTML = ''; redo(); box.focus(); };
}

/* ------------------------------------------------------------ recent positions */
// The last 20 positions converted, newest first, so one that was only read out once can be found again.
const RECENT_KEY = 'sarRecent', RECENT_MAX = 20;
function readRecent(){ try{ const l = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(l) ? l : []; }catch(e){ return []; } }
function writeRecent(l){ try{ localStorage.setItem(RECENT_KEY, JSON.stringify(l)); }catch(e){} }
function commitRecent(p){
  clearTimeout(state.recentTimer); state.pending = null;
  const text = p.text.trim();
  const list = readRecent().filter(e => !(e.text === text && e.from === p.from));
  list.unshift({t: Date.now(), text, fmt: p.fmt, from: p.from, lat: p.lat, lon: p.lon});
  writeRecent(list.slice(0, RECENT_MAX));
  renderRecent();
}
// A conversion becomes a "recent" entry straight away when it was confirmed (Enter, Convert, Paste, location),
// otherwise once the box has stayed the same for 2 s, so half-typed positions don't fill the list.
function queueRecent(raw, w, from, flags){
  if(flags.skip) return;
  const p = {text: raw, fmt: w.format, from, lat: w.latW, lon: w.lonW};
  clearTimeout(state.recentTimer);
  if(flags.commit){ commitRecent(p); return; }
  state.pending = p;
  state.recentTimer = setTimeout(() => { if($('#in').value.trim() === p.text.trim()) commitRecent(p); else state.pending = null; }, 2000);
}
function renderRecent(){
  const list = readRecent(), box = $('#recentbox'), out = $('#recentList');
  box.hidden = !list.length;
  $('#recentCount').textContent = list.length ? `(${list.length})` : '';
  out.innerHTML = '';
  const today = new Date().toDateString();
  list.forEach((e, i) => {
    const d = new Date(e.t);
    const when = d.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'}) + (d.toDateString() === today ? '' : ' ' + d.toLocaleDateString([], {day:'numeric', month:'short'}));
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.i = i;
    b.innerHTML = `<span class="rt">${esc(when)}</span><span class="rx">${esc(e.text)}</span><span class="rf">${esc(e.fmt)}${e.from !== 'WGS84' ? ' · ' + esc((DATUMS[e.from] || {label:e.from}).label.split(' (')[0]) : ''}</span>`;
    out.appendChild(b);
  });
}

async function convertSingle(){
  const seq = ++state.seq;
  const opts = readOpts();
  const raw = $('#in').value;
  saveDraft();
  const flags = {commit: !!state.commitNext, skip: !!state.skipRecord};   // set by Enter/Convert/Paste, or by loading an old entry
  state.commitNext = false; state.skipRecord = false;
  const res = $('#results');
  res.innerHTML = '';
  state.last = null;
  if(!raw.trim()){ setStatus(''); return; }
  try{
    const parsed = parseInput(raw, opts);
    let w;
    if(parsed.kind === 'w3w'){
      setStatus(`<a class="linkbtn" href="${w3wUrl(parsed.words)}" target="_blank" rel="noopener">Open ///${esc(parsed.words)} on what3words.com</a>`, 'ok');
      return;
    } else w = toWGS84(parsed, opts);

    const ctx = makeCtx(w.latW, w.lonW, opts);
    state.last = {w, ctx, opts};
    if(parsed.kind !== 'w3w') queueRecent(raw, w, parsed.wgs84 ? 'WGS84' : opts.from, flags);
    const dName = DATUMS[opts.to].label.split(' (')[0];
    let msg = `<b>Read as:</b> ${esc(w.format)}`;
    if(parsed.kind !== 'w3w' && !parsed.wgs84) msg += ` &middot; input datum ${esc(DATUMS[opts.from].label.split(' (')[0])}`;
    msg += `<br><span class="small-print">WGS84 position: ${fmtDD(w.latW, w.lonW, 6)}</span>`;
    setStatus(msg, 'ok');
    w.notes.forEach(n => $('#status').insertAdjacentHTML('beforeend', `<div class="msg warn">${n}</div>`));
    if(opts.from !== opts.to)
      $('#status').insertAdjacentHTML('beforeend', `<div class="msg warn">Datum conversion ${esc(DATUMS[opts.from].label.split(' (')[0])} → ${esc(dName)} is an approximation and can be off by a few metres. Double-check against the map.</div>`);

    const wgsOnly = opts.to !== 'WGS84' ? 'WGS84' : '';
    const dTag = opts.to !== 'WGS84' ? dName : '';
    res.appendChild(card('Decimal degrees', safeFormat('dd', ctx), {tag:dTag, note:'Google Maps / most apps (lat, lon)'}));
    res.appendChild(card('Degrees + decimal minutes', safeFormat('ddm', ctx), {tag: dTag || 'Garmin default', note:'hddd° mm.mmm′'}));
    res.appendChild(card('Degrees, minutes, seconds', safeFormat('dms', ctx), {tag:dTag}));
    const u = toUTM(ctx.lat, ctx.lon, ctx.ell, opts.utmZone);
    res.appendChild(card('UTM', safeFormat('utm', ctx), {tag:dTag, note: u ? `Zone ${u.zone}, band ${u.band} (${u.south?'southern':'northern'} hemisphere) &middot; easting / northing in metres` : 'Outside UTM limits (80°S – 84°N)'}));
    res.appendChild(card('MGRS', safeFormat('mgrs', ctx), {tag:dTag || 'NATO grid', note: opts.to!=='WGS84' ? 'MGRS is normally WGS84 only — convert to WGS84 for use with other agencies.' : 'Truncated to the square’s south-west corner'}));
    const lo = toLo(ctx.lat, ctx.lon, ctx.ell, opts.loZone);
    res.appendChild(card('SA Lo grid', safeFormat('lo', ctx), {tag:dTag, note:`Central meridian ${lo.cm}°E &middot; Y = westing, X = southing (metres)`}));

    const plus = plusEncode(w.latW, w.lonW);
    res.appendChild(card('Plus Code', plus, {tag:'WGS84', note:`Paste into Google Maps. 10-digit form: <span style="font-family:var(--mono)">${plus.slice(0,-1)}</span>`}));

    res.appendChild(card('what3words', '', {noval:true, links:[{text:'Find on what3words.com', href: w3wUrl(w.latW.toFixed(6) + ',' + w.lonW.toFixed(6))}]}));

    const wl = fmtDD(w.latW, w.lonW, 6).replace(' ', '');
    const name = 'Position';
    res.appendChild(card('Share / open', `${w.latW.toFixed(6)},${w.lonW.toFixed(6)}`, {tag:'WGS84', note:'Paste into any maps app. <b>Add to CalTopo</b> downloads a GPX and opens CalTopo; import the file there to get an exact marker.', links:[
      {text:'Google Maps', href:`https://www.google.com/maps?q=${wl}`},
      {text:'Add to CalTopo', onclick: () => $('#status').insertAdjacentHTML('beforeend', `<div class="msg ok">${calTopoAdd([{name:'Position', lat:w.latW, lon:w.lonW}], 'position.gpx')}</div>`)},
      {text:'OpenStreetMap', href:`https://www.openstreetmap.org/?mlat=${w.latW.toFixed(6)}&mlon=${w.lonW.toFixed(6)}#map=16/${w.latW.toFixed(5)}/${w.lonW.toFixed(5)}`},
      {text:'Download GPX', onclick: () => download('position.gpx', 'application/gpx+xml', gpx([{name, lat:w.latW, lon:w.lonW}]))}
    ]}));
    updateHash();
  }catch(e){
    if(seq !== state.seq) return;
    if(e instanceof ParseError) setStatus(e.message ? esc(e.message) : '', e.message ? 'err' : 'ok');
    else { console.error(e); setStatus('Something went wrong reading that.', 'err'); }
  }
}

/* ------------------------------------------------------------------- batch */
let batchRows = [];
function convertBatch(){
  saveDraft();
  const opts = readOpts();
  const fmt = $('#bfmt').value;
  const lines = $('#batchIn').value.split(/\r?\n/);
  batchRows = [];
  const tb = $('#btable tbody'); tb.innerHTML = '';
  let ok = 0, bad = 0, n = 0;
  lines.forEach(line => {
    if(!line.trim()) return;
    n++;
    let name = '', body = line, parsed, w, error = '';
    const attempt = text => { parsed = parseInput(text, opts); if(parsed.kind === 'w3w') throw new ParseError('what3words isn’t supported in lists — convert it on the Single tab.'); w = toWGS84(parsed, opts); };
    try{ attempt(line); }
    catch(e1){
      const k = line.search(/[:\t]/);
      if(k > 0){
        try{ const nm = line.slice(0,k).trim(), bd = line.slice(k+1).trim(); attempt(bd); name = nm; body = bd; }
        catch(e2){ error = e2.message || e1.message; }
      } else error = e1.message;
    }
    let out = '';
    if(!error){
      const ctx = makeCtx(w.latW, w.lonW, opts);
      out = safeFormat(fmt, ctx);
      if(out === null) error = 'Not available for this position.';
    }
    if(error){ bad++; batchRows.push({n, name, line, error}); }
    else { ok++; batchRows.push({n, name: name || ('WP' + String(n).padStart(3,'0')), line: body, read: w.format, out, latW: w.latW, lonW: w.lonW, fmt, notes: w.notes}); }
  });
  batchRows.forEach((r, idx) => {
    const tr = document.createElement('tr');
    tr.innerHTML = r.error
      ? `<td data-label="No.">${r.n}</td><td data-label="Name">${esc(r.name||'')}</td><td class="mono" data-label="Input">${esc(r.line)}</td><td colspan="3" class="bad" data-label="Problem">${esc(r.error)}</td>`
      : `<td data-label="No.">${r.n}</td><td data-label="Name">${esc(r.name)}</td><td class="mono" data-label="Input">${esc(r.line)}</td><td data-label="Read as">${esc(r.read)}${r.notes.length?' ⚠':''}</td><td class="mono outcell" data-label="Output"><span class="outval">${esc(r.out)}</span> <button type="button" class="small rowcopy" data-i="${idx}" aria-label="Copy ${esc(r.name)} output">Copy</button></td>` +
        `<td class="maplinks" data-label="Map"><a href="https://www.google.com/maps?q=${r.latW.toFixed(6)},${r.lonW.toFixed(6)}" target="_blank" rel="noopener">Google</a> &middot; <a href="#" class="calrow" data-i="${idx}" title="Downloads a GPX of this point and opens CalTopo">CalTopo + GPX</a></td>`;
    if(r.notes && r.notes.length) tr.title = r.notes.map(x => x.replace(/<[^>]+>/g,'')).join(' ');
    tb.appendChild(tr);
  });
  $('#btable').hidden = !n;
  let s = n ? `${ok} converted${bad ? `, <span class="bad">${bad} could not be read</span>` : ''}.` : '';
  if(opts.from !== opts.to && ok) s += ` Datum: ${esc(DATUMS[opts.from].label.split(' (')[0])} → ${esc(DATUMS[opts.to].label.split(' (')[0])} (approximate).`;
  if(ok && batchRows.some(r => r.notes && r.notes.length)) s += ' ⚠ = see tooltip for notes (e.g. unsigned latitude assumed south).';
  $('#bstatus').innerHTML = s ? `<div class="msg ${bad?'warn':'ok'}">${s}</div>` : '';
}
function goodRows(){ return batchRows.filter(r => !r.error); }

/* -------------------------------------------------------------------- hash */
function updateHash(){
  const o = readOpts();
  const q = $('#in').value.trim();
  const p = new URLSearchParams();
  if(q) p.set('q', q);
  p.set('from', o.from); p.set('to', o.to);
  history.replaceState(null, '', '#' + p.toString());
}

/* ---------------------------------------------------------------- settings */
function init(){
  const dFrom = $('#dFrom'), dTo = $('#dTo');
  Object.entries(DATUMS).forEach(([k,d]) => {
    dFrom.add(new Option(d.label, k)); dTo.add(new Option(d.label, k));
  });
  const lz = $('#loZone');
  for(let z=15; z<=33; z+=2) lz.add(new Option('Lo' + z, z));
  Object.entries(FORMATS).forEach(([k,f]) => $('#bfmt').add(new Option(f.title, k)));

  // restore settings
  const saved = JSON.parse(localStorage.getItem('sarSettings') || '{}');
  ['dFrom','dTo','mgrsDp','utmZone','loZone'].forEach(id => { if(saved[id] != null) $('#'+id).value = saved[id]; });
  if(saved.southDefault != null) $('#southDefault').checked = saved.southDefault;
  if(saved.bfmt) $('#bfmt').value = saved.bfmt;
  localStorage.removeItem('w3wKey');   // an earlier version stored a what3words API key here

  // from URL hash
  const hp = new URLSearchParams(location.hash.slice(1));
  if(hp.get('from') && DATUMS[hp.get('from')]) dFrom.value = hp.get('from');
  if(hp.get('to') && DATUMS[hp.get('to')]) dTo.value = hp.get('to');
  // Restore what was being typed. Opening a shared link (#q=...) shows that link's position, but a reload
  // of this page always brings back the latest draft, which can be newer than the address.
  const draft = readDraft();
  const reloaded = ((performance.getEntriesByType('navigation')[0]) || {}).type === 'reload';
  if(hp.get('q') && !(reloaded && draft.single)) $('#in').value = hp.get('q');
  else if(draft.single) $('#in').value = draft.single;
  if(draft.batch) $('#batchIn').value = draft.batch;

  const saveSettings = () => {
    const s = {southDefault: $('#southDefault').checked, bfmt: $('#bfmt').value};
    ['dFrom','dTo','mgrsDp','utmZone','loZone'].forEach(id => s[id] = $('#'+id).value);
    localStorage.setItem('sarSettings', JSON.stringify(s));
  };
  ['dFrom','dTo','mgrsDp','utmZone','loZone','southDefault','bfmt'].forEach(id => {
    $('#'+id).addEventListener('change', () => { saveSettings(); convertSingle(); if($('#batchIn').value.trim()) convertBatch(); });
  });

  // tabs
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach(x => x.setAttribute('aria-selected', x === b));
    document.querySelectorAll('.tabpanel').forEach(p => p.hidden = p.id !== b.getAttribute('aria-controls'));
    saveDraft();
  }));
  if(draft.tab && document.getElementById(draft.tab)) document.getElementById(draft.tab).click();

  // single
  let timer;
  // saved on every keystroke, not after the pause, so a refresh straight after typing loses nothing
  $('#in').addEventListener('input', () => { saveDraft(); clearTimeout(timer); timer = setTimeout(convertSingle, 350); });
  $('#batchIn').addEventListener('input', saveDraft);
  $('#in').addEventListener('keydown', e => { if(e.key === 'Enter' && !e.shiftKey){ e.preventDefault(); clearTimeout(timer); state.commitNext = true; convertSingle(); } });
  $('#go').onclick = () => { clearTimeout(timer); state.commitNext = true; convertSingle(); };

  // recent positions: tap one to bring it back
  renderRecent();
  $('#recentList').addEventListener('click', e => {
    const b = e.target.closest('button'); if(!b) return;
    const en = readRecent()[+b.dataset.i]; if(!en) return;
    if(DATUMS[en.from]) $('#dFrom').value = en.from;
    saveSettings();
    $('#in').value = en.text;
    state.skipRecord = true;            // loading an old entry shouldn't re-order the list
    convertSingle();
    window.scrollTo({top: $('#in').getBoundingClientRect().top + window.scrollY - 12, behavior: 'smooth'});
  });
  let armed = null;
  $('#recentClear').onclick = e => {
    if(!armed){ e.target.textContent = 'Tap again to clear the list'; armed = setTimeout(() => { armed = null; e.target.textContent = 'Clear recent'; }, 3000); return; }
    clearTimeout(armed); armed = null; e.target.textContent = 'Clear recent';
    writeRecent([]); renderRecent();
  };
  // don't lose a just-converted position if the page is closed or reloaded within the 2 s wait
  const flush = () => { if(state.pending) commitRecent(state.pending); };
  document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'hidden') flush(); });
  window.addEventListener('pagehide', flush);
  $('#clear').onclick = () => {
    const prev = $('#in').value;
    $('#in').value = ''; convertSingle(); $('#in').focus(); history.replaceState(null,'',location.pathname);
    offerUndo($('#status'), $('#in'), prev, convertSingle);
  };
  $('#paste').onclick = async () => {
    try{ $('#in').value = await navigator.clipboard.readText(); state.commitNext = true; convertSingle(); }
    catch(e){ setStatus('Your browser blocked clipboard access — long-press in the box and choose Paste instead.', 'warn'); }
  };
  $('#locate').onclick = () => {
    if(!navigator.geolocation){ setStatus('This browser has no location access.', 'warn'); return; }
    setStatus('Getting your location…', 'ok');
    navigator.geolocation.getCurrentPosition(p => {
      $('#dFrom').value = 'WGS84';
      $('#in').value = `${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}`;
      state.commitNext = true; convertSingle();
      $('#status').insertAdjacentHTML('beforeend', `<div class="msg ok">Device location (±${Math.round(p.coords.accuracy)} m), input datum set to WGS84.</div>`);
    }, err => setStatus('Couldn’t get location: ' + esc(err.message), 'warn'), {enableHighAccuracy:true, timeout:20000});
  };

  // examples built from a sample point so they always match the converter
  const sample = {latW:-33.9628, lonW:18.4098};
  const sctx = makeCtx(sample.latW, sample.lonW, {to:'WGS84', utmZone:null, loZone:null, mgrsDp:5});
  const ex = $('#examples');
  [['dd','DD'],['ddm','DDM'],['dms','DMS'],['utm','UTM'],['mgrs','MGRS'],['lo','Lo'],['plus','Plus Code']].forEach(([k,l]) => {
    const b = document.createElement('button'); b.className = 'chip'; b.textContent = l;
    b.onclick = () => { $('#in').value = FORMATS[k].fn(sctx); $('#dFrom').value = 'WGS84'; state.skipRecord = true; convertSingle(); };
    ex.appendChild(b);
  });

  // batch
  $('#bgo').onclick = convertBatch;
  $('#bclear').onclick = () => {
    const prev = $('#batchIn').value;
    $('#batchIn').value = ''; convertBatch();
    offerUndo($('#bstatus'), $('#batchIn'), prev, convertBatch);
  };
  $('#bcopy').onclick = e => copyText(goodRows().map(r => (r.name ? r.name + ': ' : '') + r.out).join('\n'), e.target);
  $('#bcopyvals').onclick = e => copyText(goodRows().map(r => r.out).join('\n'), e.target);
  $('#bcsv').onclick = () => {
    const q = v => '"' + String(v).replace(/"/g,'""') + '"';
    const safe = v => /^[=+\-@\t\r]/.test(String(v)) ? "'" + v : v;     // a name like =HYPERLINK(...) must not run as a formula
    const o = readOpts();
    const head = ['name','input','read_as','lat_wgs84','lon_wgs84','output_format','output_datum','output'];
    const rows = goodRows().map(r => [safe(r.name), /^[=@\t\r]/.test(r.line) ? "'" + r.line : r.line, r.read, r.latW.toFixed(7), r.lonW.toFixed(7), FORMATS[r.fmt].title, o.to, r.out].map(q).join(','));
    download('coordinates.csv', 'text/csv', [head.join(','), ...rows].join('\r\n') + '\r\n');
  };
  const pts = () => goodRows().map(r => ({name:r.name, lat:r.latW, lon:r.lonW, desc: `${r.line} → ${r.out}`}));
  $('#bcaltopo').onclick = () => {
    const g = pts();
    if(!g.length){ $('#bstatus').innerHTML = '<div class="msg warn">Convert a list first.</div>'; return; }
    $('#bstatus').insertAdjacentHTML('afterbegin', `<div class="msg ok">${calTopoAdd(g, 'waypoints.gpx')}</div>`);
  };
  $('#btable tbody').addEventListener('click', e => {
    const cb = e.target.closest('button.rowcopy');
    if(cb){ copyText(batchRows[+cb.dataset.i].out, cb); return; }
    const a = e.target.closest('a.calrow'); if(!a) return;
    e.preventDefault();
    const r = batchRows[+a.dataset.i];
    $('#bstatus').insertAdjacentHTML('afterbegin', `<div class="msg ok">${calTopoAdd([{name:r.name, lat:r.latW, lon:r.lonW, desc:`${r.line} → ${r.out}`}], (r.name || 'point').replace(/[^\w.-]+/g,'_') + '.gpx')}</div>`);
  });
  $('#bkml').onclick = () => download('waypoints.kml', 'application/vnd.google-earth.kml+xml', kml(pts()));
  $('#bjson').onclick = () => download('waypoints.json', 'application/geo+json', geojson(pts()));
  $('#bload').onclick = () => $('#bfile').click();
  $('#bfile').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if(!f) return;
    try{
      const pts = readWaypointFile(await f.text(), f.name);
      if(!pts.length){ $('#bstatus').innerHTML = '<div class="msg warn">No points found in that file. Only waypoints / markers are read, not tracks, routes or shapes.</div>'; return; }
      const lines = pts.map((p,i) => `${(p.name || 'WP' + String(i+1).padStart(3,'0')).replace(/[:\t\r\n]+/g,' ')}: ${hemiDD(p.lat, p.lon)}`);
      const box = $('#batchIn');
      box.value = (box.value.trim() ? box.value.trim() + '\n' : '') + lines.join('\n');
      $('#dFrom').value = 'WGS84';          // GPX, KML and GeoJSON are always WGS84
      convertBatch();
      $('#bstatus').insertAdjacentHTML('afterbegin', `<div class="msg ok">Loaded ${pts.length} point${pts.length===1?'':'s'} from ${esc(f.name)}. Input datum set to WGS84, which these files always use.${pts.length > 300 ? ' That is a lot of points for CalTopo, which can struggle past a few hundred.' : ''}</div>`);
    }catch(err){ $('#bstatus').innerHTML = `<div class="msg err">${esc(err.message || 'Couldn’t read that file.')}</div>`; }
  });
  $('#bgpx').onclick = () => download('waypoints.gpx', 'application/gpx+xml', gpx(goodRows().map(r => ({name:r.name, lat:r.latW, lon:r.lonW}))));

  if($('#in').value){ state.skipRecord = true; convertSingle(); }   // restoring a draft isn't a new entry
  if($('#batchIn').value.trim()) convertBatch();
}

/* ------------------------------------------- decorative scrolling feed in the header (wide screens only) */
// Real positions around southern Africa, converted by the same code as everything else, in every format and datum.
function buildCoordFeed(){
  const track = $('#coordTrack'); if(!track) return;
  const places = [[-33.9628,18.4098],[-26.2041,28.0473],[-29.8587,31.0218],[-25.7461,28.1881],[-33.9608,25.6022],[-29.0852,26.1596],
    [-23.9045,29.4689],[-25.4753,30.9694],[-28.7282,24.7499],[-28.4478,21.2561],[-33.9630,22.4617],[-33.0153,27.9116],[-28.7830,32.0377],
    [-29.6643,17.8865],[-34.4187,19.2345],[-28.9486,29.2056],[-24.9948,31.5919],[-34.1831,22.1460],[-22.5609,17.0658],[-24.6282,25.9231],
    [-25.9692,32.5732],[-29.3151,27.4869],[-17.8252,31.0335],[-26.3054,31.1367],[-30.5595,22.9375],[-31.5900,28.7800]];
  for(let i = places.length - 1; i > 0; i--){ const j = Math.floor(Math.random()*(i+1)); [places[i], places[j]] = [places[j], places[i]]; }
  const kinds = ['dd','utm','ddm','mgrs','lo','dms','plus'];
  const tags = {dd:'DD', ddm:'DDM', dms:'DMS', utm:'UTM', mgrs:'MGRS', lo:'Lo', plus:'Plus'};
  const rows = [];
  for(let i = 0; i < 26; i++){
    const kind = kinds[i % kinds.length], p = places[i % places.length];
    const datum = (kind === 'plus' || kind === 'mgrs' || Math.random() < 0.7) ? 'WGS84' : (Math.random() < 0.5 ? 'CAPE' : 'ARC1950');
    const lat = p[0] + (Math.random()-.5)*0.3, lon = p[1] + (Math.random()-.5)*0.3;
    const text = safeFormat(kind, makeCtx(lat, lon, {to: datum, utmZone: null, loZone: null, mgrsDp: 5}));
    if(text) rows.push(`<div><span class="ct">${tags[kind]}${datum !== 'WGS84' ? ' ' + (datum === 'CAPE' ? 'Cape' : 'Arc') : ''}</span>${esc(text.replace(/\s{2,}/g, ' '))}</div>`);
  }
  track.innerHTML = rows.join('') + rows.join('');          // twice, so the loop has no seam
  track.style.animationDuration = (rows.length * 1.5) + 's';
}

window.SARGEO = {DATUMS, convertDatum, toUTM, fromUTM, toMGRS, fromMGRS, toLo, fromLo, plusEncode, plusDecode,
                 parseInput, toWGS84, makeCtx, FORMATS, fmtDDM, fmtDMS, fmtDD, ParseError, gpx, kml, geojson, readWaypointFile};
init();
buildCoordFeed();
})();
