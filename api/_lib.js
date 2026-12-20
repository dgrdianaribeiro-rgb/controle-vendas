/* Banco de dados do app "Gestão de Compra" na Vercel.
   Guarda tudo em um de dois lugares (o primeiro que estiver configurado):
     1. Upstash Redis (variáveis KV_REST_API_URL/KV_REST_API_TOKEN ou UPSTASH_REDIS_REST_URL/TOKEN)
     2. Vercel Blob privado (variável BLOB_READ_WRITE_TOKEN)
   Chaves:
     auth          → { salt, hash }  (senha com PBKDF2; a senha em si nunca é guardada)
     dados         → {"meta":{"versao":N,...},"dados":{...}}  (o JSON completo do app)
     hist/<chave>  → cópia de um dia (a última gravação do dia) ou "antes-<data>" (antes de importar/restaurar)
     hist-index    → { <chave>: meta } para listar as cópias sem abrir cada uma
   Toda leitura/gravação de dados exige o cabeçalho X-App-Key com a senha. */
import { pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto"

export const NETLIFY = "https://gestao-de-compra.netlify.app" // endereço antigo, de onde os dados são trazidos
const ORIGENS = new Set(["https://dgrdianaribeiro-rgb.github.io"])

/* ---------------- armazenamento ---------------- */
const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || ""
const R_TOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || ""
const MEM = process.env.GC_TESTE_MEMORIA === "1" ? (globalThis.__gcMem ||= new Map()) : null

async function redis(cmd) {
  const r = await fetch(R_URL, { method: "POST", headers: { Authorization: `Bearer ${R_TOK}` }, body: JSON.stringify(cmd) })
  const j = await r.json()
  if (j.error) throw new Error("redis: " + j.error)
  return j.result
}
let blobMod = null
const blob = async () => (blobMod ||= await import("@vercel/blob"))
const caminhoBlob = (chave) => `gc/${chave}.json`

export const onde = () => (MEM ? "memoria" : R_URL && R_TOK ? "redis" : process.env.BLOB_READ_WRITE_TOKEN ? "blob" : "nenhum")

/** Lê o texto guardado numa chave (ou null). */
export async function ler(chave) {
  const o = onde()
  if (o === "memoria") return MEM.has(chave) ? MEM.get(chave).texto : null
  if (o === "redis") return await redis(["GET", chave])
  if (o === "blob") {
    const { get } = await blob()
    const r = await get(caminhoBlob(chave), { access: "private", useCache: false }).catch((e) => {
      if (/not.?found/i.test(String(e && (e.name || e.message)))) return null
      throw e
    })
    if (!r || r.statusCode !== 200) return null
    return await new Response(r.stream).text()
  }
  throw new Error("Banco de dados não configurado.")
}
async function lerComEtag(chave) {
  const o = onde()
  if (o === "blob") {
    const { get } = await blob()
    const r = await get(caminhoBlob(chave), { access: "private", useCache: false }).catch((e) => {
      if (/not.?found/i.test(String(e && (e.name || e.message)))) return null
      throw e
    })
    if (!r || r.statusCode !== 200) return { texto: null, etag: null }
    return { texto: await new Response(r.stream).text(), etag: r.blob.etag }
  }
  return { texto: await ler(chave), etag: null }
}

/** Grava o texto numa chave. seNovo: só grava se a chave não existir (devolve false se já existia). */
export async function gravar(chave, texto, { seNovo = false } = {}) {
  const o = onde()
  if (o === "memoria") {
    if (seNovo && MEM.has(chave)) return false
    MEM.set(chave, { texto, etag: randomBytes(6).toString("hex") })
    return true
  }
  if (o === "redis") return (await redis(seNovo ? ["SET", chave, texto, "NX"] : ["SET", chave, texto])) === "OK"
  if (o === "blob") {
    const { put } = await blob()
    try {
      await put(caminhoBlob(chave), texto, {
        access: "private", addRandomSuffix: false, allowOverwrite: !seNovo, contentType: "application/json", cacheControlMaxAge: 60,
      })
      return true
    } catch (e) {
      if (seNovo && /exist/i.test(String(e && e.message))) return false
      throw e
    }
  }
  throw new Error("Banco de dados não configurado.")
}

/* Lua: grava "dados" só se a versão guardada for a esperada (troca atômica). */
const LUA_CAS = `local cur = redis.call('GET', KEYS[1])
local v = 0
if cur then v = tonumber(string.match(cur, '^{"meta":{"versao":(%d+)')) or 0 end
if tonumber(ARGV[2]) ~= v then return 0 end
redis.call('SET', KEYS[1], ARGV[1])
return 1`

/** Lê os dados guardados: { texto, meta, versao, etag } */
export async function lerDados() {
  const { texto, etag } = await lerComEtag("dados")
  if (!texto) return { texto: null, meta: null, versao: 0, etag: null }
  const meta = JSON.parse(texto).meta || {}
  return { texto, meta, versao: Number(meta.versao) || 0, etag }
}
/** Pedaço do JSON guardado que contém só os dados do app (sem o meta). */
export const parteDados = (texto) => JSON.stringify(JSON.parse(texto).dados)

/** Grava os dados se a versão atual ainda for "versaoEsperada". Devolve true/false. */
export async function gravarDados(textoDados, meta, versaoEsperada, etagEsperado) {
  const corpo = `{"meta":${JSON.stringify(meta)},"dados":${textoDados}}`
  const o = onde()
  if (o === "memoria") {
    const cur = MEM.get("dados")
    const v = cur ? Number(JSON.parse(cur.texto).meta.versao) || 0 : 0
    if (v !== versaoEsperada) return false
    MEM.set("dados", { texto: corpo, etag: randomBytes(6).toString("hex") })
    return true
  }
  if (o === "redis") return (await redis(["EVAL", LUA_CAS, "1", "dados", corpo, String(versaoEsperada)])) === 1
  if (o === "blob") {
    const { put } = await blob()
    try {
      await put(caminhoBlob("dados"), corpo, {
        access: "private", addRandomSuffix: false, contentType: "application/json", cacheControlMaxAge: 60,
        ...(etagEsperado ? { ifMatch: etagEsperado } : { allowOverwrite: false }),
      })
      return true
    } catch (e) {
      if (/precondition|exist/i.test(String(e && (e.name || e.message)))) return false
      throw e
    }
  }
  throw new Error("Banco de dados não configurado.")
}

/** Guarda uma cópia no histórico e atualiza o índice. */
export async function guardarHist(chave, textoDados, meta) {
  await gravar(`hist/${chave}`, `{"meta":${JSON.stringify(meta)},"dados":${textoDados}}`)
  const idx = JSON.parse((await ler("hist-index")) || "{}")
  idx[chave] = { salvoEm: meta.salvoEm || "", aparelho: meta.aparelho || "", motivo: meta.motivo || "" }
  await gravar("hist-index", JSON.stringify(idx))
}
export async function listarHist() {
  const idx = JSON.parse((await ler("hist-index")) || "{}")
  return Object.entries(idx).map(([chave, m]) => ({ chave, ...m })).sort((a, b) => (a.chave < b.chave ? 1 : -1))
}

/* ---------------- senha e respostas ---------------- */
export const hashSenha = (senha, salt) => pbkdf2Sync(senha, salt, 210000, 32, "sha256").toString("hex")
export const novoSalt = () => randomBytes(16).toString("hex")
const espera = (ms) => new Promise((r) => setTimeout(r, ms))

export async function senhaOk(req) {
  const senha = req.headers.get("x-app-key") || ""
  const t = await ler("auth")
  if (!t || !senha) return false
  const auth = JSON.parse(t)
  const a = Buffer.from(hashSenha(senha, auth.salt), "hex")
  const b = Buffer.from(auth.hash, "hex")
  const ok = a.length === b.length && timingSafeEqual(a, b)
  if (!ok) await espera(800) // freia tentativas repetidas
  return ok
}

export function cors(req) {
  const o = req.headers.get("origin") || ""
  if (!ORIGENS.has(o)) return {}
  return {
    "Access-Control-Allow-Origin": o,
    "Access-Control-Allow-Headers": "Content-Type, X-App-Key, If-Match",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Expose-Headers": "ETag",
    Vary: "Origin",
  }
}
export function json(req, body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors(req), ...extra },
  })
}
export function bruto(req, texto, status = 200, extra = {}) {
  return new Response(texto, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors(req), ...extra },
  })
}
export const opcoes = (req) => new Response(null, { status: 204, headers: cors(req) })
export const versaoTag = (v) => `"v${Number(v) || 0}"`
export const hoje = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10) // dia em Brasília
export const diaDe = (iso) => (iso ? new Date(new Date(iso).getTime() - 3 * 3600_000).toISOString().slice(0, 10) : "")

/* ---------------- trazer do Netlify ---------------- */
/** Busca dados + histórico no endereço antigo usando a senha. Devolve { status, dados?, meta?, hist? } */
export async function buscarNoNetlify(senha) {
  const h = { "X-App-Key": senha }
  const r = await fetch(`${NETLIFY}/api/dados`, { headers: h, cache: "no-store" })
  if (r.status === 401) return { status: 401 }
  if (!r.ok) return { status: 502 }
  const j = await r.json()
  const hist = []
  try {
    const lh = await fetch(`${NETLIFY}/api/historico`, { headers: h, cache: "no-store" })
    const itens = lh.ok ? (await lh.json()).itens || [] : []
    for (const it of itens) {
      const c = await fetch(`${NETLIFY}/api/historico/${encodeURIComponent(it.chave)}`, { headers: h, cache: "no-store" })
      if (!c.ok) continue
      const cj = await c.json()
      if (cj.dados) hist.push({ chave: it.chave, meta: { salvoEm: it.salvoEm || "", aparelho: it.aparelho || "", motivo: it.motivo || "" }, dados: cj.dados })
    }
  } catch (e) { /* o histórico é um extra: se falhar, segue só com os dados */ }
  return { status: 200, dados: j.dados, meta: j.meta || {}, hist }
}
