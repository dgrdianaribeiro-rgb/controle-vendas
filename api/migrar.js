/* Ajustes → "Trazer de novo do endereço antigo": substitui os dados daqui pelos do Netlify
   (a versão atual fica guardada no histórico). Só para emergência, se algo foi salvo lá por engano. */
import { lerDados, gravarDados, guardarHist, parteDados, buscarNoNetlify, senhaOk, json, opcoes, versaoTag } from "./_lib.js"

export const OPTIONS = opcoes
export const config = { maxDuration: 120 }
export async function POST(req) {
  if (!(await senhaOk(req))) return json(req, { erro: "Senha incorreta." }, 401)
  const n = await buscarNoNetlify(req.headers.get("x-app-key")).catch(() => ({ status: 502 }))
  if (n.status === 401) return json(req, { erro: "A senha do endereço antigo é diferente." }, 401)
  if (n.status !== 200 || !n.dados) return json(req, { erro: "Não consegui buscar os dados no endereço antigo." }, 502)
  const atual = await lerDados()
  const agora = new Date().toISOString()
  if (atual.texto) await guardarHist(`antes-${agora.slice(0, 19).replace(/[:T]/g, "-")}`, parteDados(atual.texto), { ...atual.meta, motivo: "cópia automática antes de trazer do Netlify" })
  const meta = { versao: atual.versao + 1, salvoEm: agora, aparelho: "Mudança do Netlify", motivo: "dados trazidos de novo do endereço antigo", dia: agora }
  if (!(await gravarDados(JSON.stringify(n.dados), meta, atual.versao, atual.etag))) return json(req, { erro: "Os dados mudaram agora mesmo. Tente de novo." }, 409)
  return json(req, { ok: true }, 200, { ETag: versaoTag(meta.versao) })
}
