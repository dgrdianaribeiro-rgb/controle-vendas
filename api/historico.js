import { ler, listarHist, senhaOk, json, bruto, opcoes } from "./_lib.js"

export const OPTIONS = opcoes
export async function GET(req) {
  if (!(await senhaOk(req))) return json(req, { erro: "Senha incorreta." }, 401)
  const chave = new URL(req.url).searchParams.get("chave")
  if (!chave) return json(req, { itens: await listarHist() })
  if (!/^[\w-]+$/.test(chave)) return json(req, { erro: "Não encontrado." }, 404)
  const t = await ler(`hist/${chave}`)
  if (!t) return json(req, { erro: "Não encontrado." }, 404)
  return bruto(req, `{"dados":${JSON.stringify(JSON.parse(t).dados)}}`)
}
