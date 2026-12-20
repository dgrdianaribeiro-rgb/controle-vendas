/* Primeiro acesso no endereço novo: confere a senha no endereço antigo (Netlify),
   traz os dados e as cópias do histórico e só então grava a senha aqui. */
import { ler, gravar, gravarDados, guardarHist, buscarNoNetlify, hashSenha, novoSalt, json, opcoes, onde } from "./_lib.js"

export const OPTIONS = opcoes
export const config = { maxDuration: 120 }
export async function POST(req) {
  if (onde() === "nenhum") return json(req, { erro: "O banco de dados ainda não foi ligado ao site." }, 503)
  const { senha } = await req.json().catch(() => ({}))
  if (!senha || senha.length < 6) return json(req, { erro: "A senha precisa ter pelo menos 6 caracteres." }, 400)
  if (await ler("auth")) return json(req, { erro: "A senha já foi criada." }, 409)

  const n = await buscarNoNetlify(senha).catch(() => ({ status: 502 }))
  if (n.status === 401) return json(req, { erro: "Essa não é a senha que você usa no app. Digite a mesma senha de sempre." }, 401)
  if (n.status !== 200) return json(req, { erro: "Não consegui buscar seus dados no endereço antigo agora. Tente de novo em alguns minutos." }, 502)

  let copias = 0
  if (n.dados && !(await ler("dados"))) {
    for (const h of n.hist) { await guardarHist(h.chave, JSON.stringify(h.dados), h.meta); copias++ }
    const meta = { versao: 1, salvoEm: n.meta.salvoEm || new Date().toISOString(), aparelho: "Mudança do Netlify", motivo: "dados trazidos do endereço antigo", dia: new Date().toISOString() }
    await gravarDados(JSON.stringify(n.dados), meta, 0, null)
  }
  const salt = novoSalt()
  const ok = await gravar("auth", JSON.stringify({ salt, hash: hashSenha(senha, salt), criadaEm: new Date().toISOString() }), { seNovo: true })
  if (!ok) return json(req, { erro: "A senha já foi criada." }, 409)
  return json(req, { ok: true, trouxe: !!n.dados, copias })
}
