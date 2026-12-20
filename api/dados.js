import { lerDados, gravarDados, guardarHist, parteDados, senhaOk, json, bruto, opcoes, versaoTag, diaDe } from "./_lib.js"

export const OPTIONS = opcoes

export async function GET(req) {
  if (!(await senhaOk(req))) return json(req, { erro: "Senha incorreta." }, 401)
  const d = await lerDados()
  if (!d.texto) return json(req, { dados: null })
  return bruto(req, d.texto, 200, { ETag: versaoTag(d.versao) })
}

export async function PUT(req) {
  if (!(await senhaOk(req))) return json(req, { erro: "Senha incorreta." }, 401)
  const corpo = await req.json().catch(() => null)
  if (!corpo || typeof corpo.dados !== "object" || corpo.dados === null) return json(req, { erro: "Dados inválidos." }, 400)
  const textoNovo = JSON.stringify(corpo.dados)
  const motivo = String(corpo.motivo || "").slice(0, 120)
  const ifMatch = req.headers.get("if-match")

  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const atual = await lerDados()
    // controle de versão: quem grava com versão velha recebe 409 com a versão mais nova
    const conflito = !!atual.texto && !!ifMatch && ifMatch !== "*" && (ifMatch === "novo" || ifMatch !== versaoTag(atual.versao))
    if (conflito) return bruto(req, `{"erro":"conflito","dados":${parteDados(atual.texto)}}`, 409, { ETag: versaoTag(atual.versao) })

    const agora = new Date().toISOString()
    const meta = { versao: atual.versao + 1, salvoEm: agora, aparelho: String(corpo.aparelho || "").slice(0, 80), motivo, dia: agora }
    if (atual.texto) {
      // primeira gravação de um dia novo: a versão guardada é a última do dia anterior → vai para o histórico
      const diaAtual = diaDe(atual.meta.dia || atual.meta.salvoEm)
      if (diaAtual && diaAtual !== diaDe(agora)) await guardarHist(diaAtual, parteDados(atual.texto), atual.meta)
      // antes de substituir tudo (importação/restauração), guarda o que havia
      if (/import|restaur|netlify/i.test(motivo)) await guardarHist(`antes-${agora.slice(0, 19).replace(/[:T]/g, "-")}`, parteDados(atual.texto), { ...atual.meta, motivo: "cópia automática antes de " + motivo })
    }
    if (await gravarDados(textoNovo, meta, atual.versao, atual.etag)) {
      return json(req, { ok: true, salvoEm: agora, versao: meta.versao }, 200, { ETag: versaoTag(meta.versao) })
    }
    // outra gravação entrou no meio: tenta de novo (e, se o aparelho estava com versão velha, vira 409)
  }
  return json(req, { erro: "Muitas gravações ao mesmo tempo. Tente de novo." }, 503)
}
