# Controle de Vendas e Cobranças

Painel de vendas, clientes, produtos, parcelas, pagamentos e contas a pagar — feito para acompanhar vendas de Boticário, Natura, Eudora e Avon.

Site principal: **https://gestao-de-compra.vercel.app** (Vercel, projeto `controle-vendas`, publicado a cada push na `main`). Os dados ficam num banco Upstash Redis ligado ao projeto, protegidos por senha, e aparecem iguais em qualquer navegador ou celular. Cada alteração é salva sozinha e o app guarda a última versão de cada dia (Ajustes → Cópias).

- `api/`: rotas `/api/status`, `/api/setup`, `/api/dados`, `/api/historico`, `/api/migrar` (senha com PBKDF2, gravação com controle de versão atômico). Sem Redis, usa Vercel Blob privado.
- Endereço anterior: https://gestao-de-compra.netlify.app (`netlify/functions/dados.mts`). No primeiro acesso ao endereço novo, a mesma senha trouxe os dados e as cópias de lá; Ajustes → Trazer de novo do endereço antigo repete isso se precisar.
- O site antigo no GitHub Pages continua funcionando só no navegador e tem o botão **Ajustes → Levar meus dados para a nuvem**.

Não suba dados reais de clientes neste repositório — ele é público. Guarde qualquer backup (`.json`) fora do controle de versão.
