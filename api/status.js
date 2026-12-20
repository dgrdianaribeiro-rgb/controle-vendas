import { ler, onde, json, opcoes } from "./_lib.js"

export const OPTIONS = opcoes
export async function GET(req) {
  if (onde() === "nenhum") return json(req, { configurado: false, temDados: false, banco: "nenhum" })
  const [auth, dados] = await Promise.all([ler("auth"), ler("dados")])
  return json(req, { configurado: !!auth, temDados: !!dados, banco: onde() })
}
