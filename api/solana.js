/* ===================================================================
   Lector de pools de liquidez de Solana
   Le pasas una dirección de billetera y devuelve sus posiciones de
   Orca, Raydium y Meteora, ya con su valor, su rango y sus comisiones.

   Existe porque los RPC gratuitos no dejan preguntar "qué tiene esta
   billetera" desde un navegador. Aquí sí se puede, porque la clave de
   Helius se queda en el servidor y nadie la ve.
   =================================================================== */

import { createHash } from "node:crypto";

const RPC = process.env.HELIUS_URL
  || (process.env.HELIUS_KEY ? `https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_KEY}` : null);

const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const TOKEN_SPL  = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const PROGRAMAS  = {
  orca:    "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc",
  raydium: "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK",
  meteora: "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG",
};
const NOMBRE = { orca:"Orca", raydium:"Raydium", meteora:"Meteora" };

/* ---------- base58 ---------- */
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function aBytes(s){
  let n = 0n;
  for (const c of s){ const i = B58.indexOf(c); if (i < 0) return null; n = n*58n + BigInt(i); }
  let h = n.toString(16); if (h.length % 2) h = "0"+h;
  const b = Buffer.from(h === "0" ? "" : h, "hex");
  let ceros = 0; while (ceros < s.length && s[ceros] === "1") ceros++;
  return Buffer.concat([Buffer.alloc(ceros), b]);
}
function aB58(b){
  let n = 0n; for (const x of b) n = n*256n + BigInt(x);
  let s = ""; while (n > 0n){ s = B58[Number(n % 58n)] + s; n /= 58n; }
  let ceros = 0; while (ceros < b.length && b[ceros] === 0) ceros++;
  return "1".repeat(ceros) + s;
}
const esDireccion = s => typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) && aBytes(s)?.length === 32;

/* ---------- RPC ---------- */
let idRpc = 0;
async function rpc(metodo, params){
  const r = await fetch(RPC, {
    method: "POST", headers: {"content-type":"application/json"},
    body: JSON.stringify({ jsonrpc:"2.0", id: ++idRpc, method: metodo, params }),
  });
  if (!r.ok) throw new Error(`el RPC respondió ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error(j.error.message || "error del RPC");
  return j.result;
}
async function cuentas(dirs, enc = "base64"){
  const out = [];
  for (let i = 0; i < dirs.length; i += 100)
    out.push(...(await rpc("getMultipleAccounts", [dirs.slice(i,i+100), {encoding:enc}])).value);
  return out;
}
const crudo = v => v ? Buffer.from(v.data[0], "base64") : null;
const u    = (b,o,n) => { let v = 0n; for (let i = n-1; i >= 0; i--) v = v*256n + BigInt(b[o+i]); return v; };
const i32  = (b,o) => b.readInt32LE(o);

function pda(semilla, mint, programa){
  const sem = Buffer.from(semilla), m = aBytes(mint), pr = aBytes(programa);
  const suf = Buffer.from("ProgramDerivedAddress");
  const out = [];
  for (let bump = 255; bump > 245; bump--)
    out.push(aB58(createHash("sha256")
      .update(Buffer.concat([sem, m, Buffer.from([bump]), pr, suf])).digest()));
  return out;
}

/* ---------- matemáticas de liquidez concentrada ---------- */
const Q = 2n ** 64n;
const raizDeTick = t => BigInt(Math.floor(Math.pow(1.0001, t/2) * 2**64));
function cantidades(L, sp, sa, sb){
  if (sp <= sa) return [ (L*Q*(sb-sa))/(sa*sb), 0n ];
  if (sp <  sb) return [ (L*Q*(sb-sp))/(sp*sb), (L*(sp-sa))/Q ];
  return [ 0n, (L*(sb-sa))/Q ];
}

/* ---------- comisiones pendientes de Orca ---------- */
const M128 = 2n ** 128n;
const TA_CLASICO = "4561bdbe6e0742bb", TA_DINAMICO = "11d8f68ee1c7da38";
function fueraDelTick(b, start, t, sp){
  const i = Math.floor((t - start) / sp), d = b.subarray(0,8).toString("hex");
  if (d === TA_CLASICO){
    const o = 12 + i*113;
    return b[o] ? [u(b,o+33,16), u(b,o+49,16)] : [0n,0n];
  }
  if (d === TA_DINAMICO){
    let o = 60;
    for (let k = 0; k < i; k++) o += (b[o] === 1 ? 113 : 1);
    return b[o] === 1 ? [u(b,o+33,16), u(b,o+49,16)] : [0n,0n];
  }
  return [0n,0n];
}

/* ---------- precios ---------- */
async function precios(mints){
  if (!mints.length) return {};
  try{
    const r = await fetch("https://lite-api.jup.ag/price/v3?ids=" + mints.join(","));
    if (!r.ok) return {};
    const j = await r.json(), px = {};
    for (const k in j) if (j[k]?.usdPrice) px[k.toLowerCase()] = j[k].usdPrice;
    return px;
  }catch(e){ return {}; }
}
async function simbolos(mints){
  const out = {};
  await Promise.all(mints.map(async m => {
    try{
      const r = await fetch("https://lite-api.jup.ag/tokens/v2/search?query=" + m);
      const j = await r.json();
      out[m] = (Array.isArray(j) && j[0]?.symbol) || m.slice(0,5);
    }catch(e){ out[m] = m.slice(0,5); }
  }));
  return out;
}

/* ---------- lo gordo ---------- */
async function posicionesDe(billetera){
  // 1. los NFT que pueden ser una posición
  const mints = [];
  for (const prog of [TOKEN_2022, TOKEN_SPL]){
    const r = await rpc("getTokenAccountsByOwner",
      [billetera, {programId: prog}, {encoding:"jsonParsed"}]);
    for (const c of r.value){
      const i = c.account.data.parsed.info;
      if (i.tokenAmount.uiAmount === 1 && i.tokenAmount.decimals === 0) mints.push(i.mint);
    }
  }
  if (!mints.length) return [];

  // 2. a qué protocolo pertenece cada uno
  const cand = [], dueno = [];
  for (const m of mints)
    for (const [tipo, prog] of Object.entries(PROGRAMAS))
      for (const d of pda("position", m, prog)){ cand.push(d); dueno.push([m, tipo]); }
  const halladas = new Map();
  (await cuentas(cand)).forEach((v, k) => {
    const b = crudo(v), [m, tipo] = dueno[k];
    if (b && b.length > 200 && !halladas.has(m)) halladas.set(m, {tipo, pos: cand[k], b});
  });
  if (!halladas.size) return [];

  // 3. los pools
  const dePool = new Map();
  for (const [m, x] of halladas)
    dePool.set(m, x.tipo === "raydium" ? aB58(x.b.subarray(41,73)) : aB58(x.b.subarray(8,40)));
  const pools = [...new Set(dePool.values())];
  const infoPool = {};
  (await cuentas(pools)).forEach((v,i) => { const b = crudo(v); if (b) infoPool[pools[i]] = b; });

  // 4. los tokens de cada pool
  const mintsTok = new Set();
  for (const [m, x] of halladas){
    const w = infoPool[dePool.get(m)]; if (!w) continue;
    if (x.tipo === "orca")        { mintsTok.add(aB58(w.subarray(101,133))); mintsTok.add(aB58(w.subarray(181,213))); }
    else if (x.tipo === "raydium"){ mintsTok.add(aB58(w.subarray(73,105)));  mintsTok.add(aB58(w.subarray(105,137))); }
    else                          { mintsTok.add(aB58(w.subarray(168,200))); mintsTok.add(aB58(w.subarray(200,232))); }
  }
  const listaTok = [...mintsTok];
  const infoTok = {};
  (await cuentas(listaTok, "jsonParsed")).forEach((v,i) => {
    infoTok[listaTok[i]] = v?.data?.parsed?.info?.decimals ?? 9;
  });
  const [px, sim] = await Promise.all([precios(listaTok), simbolos(listaTok)]);

  // 5. los tick arrays de Orca, para las comisiones aún no apuntadas
  const candTA = [], startTA = [];
  for (const [m, x] of halladas){
    if (x.tipo !== "orca") continue;
    const w = infoPool[dePool.get(m)]; if (!w) continue;
    const sp = Number(u(w,41,2)), ts = 88*sp;
    for (const t of [i32(x.b,88), i32(x.b,92)]){
      const start = Math.floor(t/ts)*ts;
      const sem = Buffer.concat([Buffer.from("tick_array"), aBytes(dePool.get(m)),
                                 Buffer.from(String(start))]);
      for (let bump = 255; bump > 245; bump--){
        candTA.push(aB58(createHash("sha256").update(Buffer.concat([
          sem, Buffer.from([bump]), aBytes(PROGRAMAS.orca), Buffer.from("ProgramDerivedAddress")
        ])).digest()));
        startTA.push(start);
      }
    }
  }
  const ta = {};
  if (candTA.length) (await cuentas(candTA)).forEach((v,k) => {
    const b = crudo(v); if (b && i32(b,8) === startTA[k]) ta[startTA[k]] = b;
  });

  // 6. montar el resultado
  const salida = [];
  for (const [m, x] of halladas){
    const w = infoPool[dePool.get(m)]; if (!w) continue;
    const b = x.b;
    let mA, mB, L, tl, tu, sp, sa, sb, fA = 0n, fB = 0n, escalaQ = false;

    if (x.tipo === "orca"){
      mA = aB58(w.subarray(101,133)); mB = aB58(w.subarray(181,213));
      L = u(b,72,16); tl = i32(b,88); tu = i32(b,92);
      sp = u(w,65,16); sa = raizDeTick(tl); sb = raizDeTick(tu);
      const spc = Number(u(w,41,2)), ts = 88*spc, tick = i32(w,81);
      const gA = u(w,165,16), gB = u(w,245,16);
      const iL = Math.floor(tl/ts)*ts, iU = Math.floor(tu/ts)*ts;
      if (ta[iL] && ta[iU]){
        const [loA,loB] = fueraDelTick(ta[iL], iL, tl, spc);
        const [hiA,hiB] = fueraDelTick(ta[iU], iU, tu, spc);
        const bajoA = tick >= tl ? loA : (gA-loA+M128)%M128;
        const bajoB = tick >= tl ? loB : (gB-loB+M128)%M128;
        const altoA = tick <  tu ? hiA : (gA-hiA+M128)%M128;
        const altoB = tick <  tu ? hiB : (gB-hiB+M128)%M128;
        const dA = (gA-bajoA-altoA+2n*M128)%M128, dB = (gB-bajoB-altoB+2n*M128)%M128;
        fA = u(b,112,8) + (L*((dA-u(b,96,16)+M128)%M128))/Q;
        fB = u(b,136,8) + (L*((dB-u(b,120,16)+M128)%M128))/Q;
      } else { fA = u(b,112,8); fB = u(b,136,8); }
    } else if (x.tipo === "raydium"){
      mA = aB58(w.subarray(73,105)); mB = aB58(w.subarray(105,137));
      L = u(b,81,16); tl = i32(b,73); tu = i32(b,77);
      sp = u(w,253,16); sa = raizDeTick(tl); sb = raizDeTick(tu);
      fA = u(b,129,8); fB = u(b,137,8);
    } else {
      mA = aB58(w.subarray(168,200)); mB = aB58(w.subarray(200,232));
      L = u(b,152,16); sa = u(w,424,16); sb = u(w,440,16); sp = u(w,456,16);
      fA = u(b,136,8); fB = u(b,144,8); escalaQ = true;
    }
    if (L === 0n) continue;                            // cerrada

    const dA = infoTok[mA] ?? 9, dB = infoTok[mB] ?? 6;
    let [qa, qb] = cantidades(L, sp, sa, sb);
    if (escalaQ){ qa /= Q; qb /= Q; }
    const cA = Number(qa)/10**dA, cB = Number(qb)/10**dB;
    const pA = px[mA.toLowerCase()] ?? 0, pB = px[mB.toLowerCase()] ?? 0;
    const esc = Math.pow(10, dA-dB);
    const lo = escalaQ ? Math.pow(Number(sa)/Number(Q),2)*esc : Math.pow(1.0001,tl)*esc;
    const hi = escalaQ ? Math.pow(Number(sb)/Number(Q),2)*esc : Math.pow(1.0001,tu)*esc;
    const ahora = escalaQ ? Math.pow(Number(sp)/Number(Q),2)*esc
                          : Math.pow(1.0001, x.tipo==="orca" ? i32(w,81) : i32(w,269))*esc;
    const sA = sim[mA] || mA.slice(0,5), sB = sim[mB] || mB.slice(0,5);
    const valor = cA*pA + cB*pB;
    const pen   = (Number(fA)/10**dA)*pA + (Number(fB)/10**dB)*pB;

    salida.push({
      id: `solana:${x.pos}`, par: `${sA}/${sB}`, proto: NOMBRE[x.tipo], red: "solana",
      dir: billetera, t0: 0, t1: 0, abierta: true,
      dep: 0, ret: 0, valor, cob: 0, pen, comis: pen, res: 0, hodl: null,
      pmin: lo, pmax: hi, pnow: ahora,
      cur: [{s:sA, q:cA, v:cA*pA}, {s:sB, q:cB, v:cB*pB}], prov: [],
      pos: x.pos,
    });
  }
  return salida;
}

/* ---------- la función ---------- */
export default async function handler(req, res){
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=240");
  if (req.method === "OPTIONS") return res.status(204).end();

  if (!RPC) return res.status(500).json({error:"Falta la clave: pon HELIUS_KEY en las variables de entorno."});

  const wallet = (req.query?.wallet || "").trim();
  if (!esDireccion(wallet)) return res.status(400).json({error:"Eso no parece una dirección de Solana."});

  try{
    const posiciones = await posicionesDe(wallet);
    return res.status(200).json({ wallet, generado: new Date().toISOString(), posiciones });
  }catch(e){
    return res.status(502).json({ error: "No pude leer la cadena: " + e.message });
  }
}
