import { getStore } from "@netlify/blobs"
import type { Config, Context } from "@netlify/functions"
import { pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto"

/* Banco de dados do app "Gestão de Compra".
   Tudo fica num store privado do Netlify Blobs:
     auth             → { salt, hash }  (senha com PBKDF2; a senha em si nunca é guardada)
     dados            → o JSON completo do app
     hist/AAAA-MM-DD  → uma cópia por dia (a última gravação do dia), para voltar atrás
   Toda leitura/gravação exige o cabeçalho X-App-Key com a senha. */

const ORIGENS = new Set(["https://dgrdianaribeiro-rgb.github.io"]) // site antigo, para levar os dados para a nuvem
const store = () => getStore({ name: "gestao-de-compra", consistency: "strong" })

function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") || ""
  if (!ORIGENS.has(o)) return {}
  return {
    "Access-Control-Allow-Origin": o,
    "Access-Control-Allow-Headers": "Content-Type, X-App-Key, If-Match",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Expose-Headers": "ETag",
    "Vary": "Origin",
  }
}
function json(req: Request, body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors(req), ...extra },
  })
}
const hashSenha = (senha: string, salt: string) => pbkdf2Sync(senha, salt, 210000, 32, "sha256").toString("hex")
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function senhaOk(req: Request): Promise<boolean> {
  const senha = req.headers.get("x-app-key") || ""
  const auth = (await store().get("auth", { type: "json" })) as { salt: string; hash: string } | null
  if (!auth || !senha) return false
  const a = Buffer.from(hashSenha(senha, auth.salt), "hex")
  const b = Buffer.from(auth.hash, "hex")
  const ok = a.length === b.length && timingSafeEqual(a, b)
  if (!ok) await espera(800) // freia tentativas repetidas
  return ok
}
const versaoTag = (m: unknown) => `"v${Number((m as any)?.versao) || 0}"`
const hoje = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10) // dia em Brasília

export default async (req: Request, context: Context) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) })
  const rota = new URL(req.url).pathname.replace(/\/+$/, "")
  const s = store()

  if (rota === "/api/status") {
    const auth = await s.getMetadata("auth")
    const dados = await s.getMetadata("dados")
    return json(req, { configurado: !!auth, temDados: !!dados })
  }

  if (rota === "/api/setup" && req.method === "POST") {
    const { senha } = (await req.json().catch(() => ({}))) as { senha?: string }
    if (!senha || senha.length < 6) return json(req, { erro: "A senha precisa ter pelo menos 6 caracteres." }, 400)
    const salt = randomBytes(16).toString("hex")
    const { modified } = await s.setJSON("auth", { salt, hash: hashSenha(senha, salt), criadaEm: new Date().toISOString() }, { onlyIfNew: true })
    if (!modified) return json(req, { erro: "A senha já foi criada." }, 409)
    return json(req, { ok: true })
  }

  if (!(await senhaOk(req))) return json(req, { erro: "Senha incorreta." }, 401)

  if (rota === "/api/dados") {
    if (req.method === "GET") {
      const r = await s.getWithMetadata("dados", { type: "text" })
      if (!r) return json(req, { dados: null }, 200)
      return new Response(`{"dados":${r.data},"meta":${JSON.stringify(r.metadata || {})}}`, {
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ETag: versaoTag(r.metadata), ...cors(req) },
      })
    }
    if (req.method === "PUT") {
      const corpo = (await req.json().catch(() => null)) as { dados?: unknown; aparelho?: string; motivo?: string } | null
      if (!corpo || typeof corpo.dados !== "object" || corpo.dados === null) return json(req, { erro: "Dados inválidos." }, 400)
      const texto = JSON.stringify(corpo.dados)
      const meta = { salvoEm: new Date().toISOString(), aparelho: String(corpo.aparelho || "").slice(0, 80), motivo: String(corpo.motivo || "").slice(0, 120) }
      const ifMatch = req.headers.get("if-match")
      const atual = await s.getMetadata("dados")
      // controle de versão próprio: cada gravação aumenta "versao"; quem gravar com versão velha recebe 409
      const verAtual = Number((atual?.metadata as any)?.versao) || 0
      const tagAtual = versaoTag(atual?.metadata)
      const conflito = !!atual && !!ifMatch && ifMatch !== "*" && (ifMatch === "novo" || (ifMatch !== tagAtual && ifMatch !== atual.etag))
      if (conflito) {
        const r = await s.getWithMetadata("dados", { type: "text" })
        return new Response(`{"erro":"conflito","dados":${r ? r.data : "null"}}`, {
          status: 409, headers: { "Content-Type": "application/json; charset=utf-8", ETag: versaoTag(r?.metadata), ...cors(req) },
        })
      }
      ;(meta as any).versao = verAtual + 1
      // antes de substituir tudo (importação/restauração), guarda o que havia
      if (atual && corpo.motivo && /import|restaur/i.test(corpo.motivo)) {
        const antes = await s.get("dados", { type: "text" })
        if (antes) await s.set(`hist/antes-${Date.now()}`, antes, { metadata: { motivo: "cópia automática antes de " + corpo.motivo } })
      }
      await s.set("dados", texto, { metadata: meta })
      context.waitUntil(s.set(`hist/${hoje()}`, texto, { metadata: meta }))
      return json(req, { ok: true, salvoEm: meta.salvoEm, versao: (meta as any).versao }, 200, { ETag: versaoTag(meta) })
    }
  }

  if (rota === "/api/historico" && req.method === "GET") {
    const { blobs } = await s.list({ prefix: "hist/" })
    const itens = await Promise.all(
      blobs.map(async (b) => ({ chave: b.key.slice(5), ...(((await s.getMetadata(b.key))?.metadata) || {}) })),
    )
    itens.sort((a, b) => (a.chave < b.chave ? 1 : -1))
    return json(req, { itens })
  }
  const m = rota.match(/^\/api\/historico\/([\w-]+)$/)
  if (m && req.method === "GET") {
    const t = await s.get(`hist/${m[1]}`, { type: "text" })
    if (!t) return json(req, { erro: "Não encontrado." }, 404)
    return new Response(`{"dados":${t}}`, { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors(req) } })
  }

  return json(req, { erro: "Rota não encontrada." }, 404)
}

export const config: Config = {
  path: ["/api/status", "/api/setup", "/api/dados", "/api/historico", "/api/historico/*"],
}
