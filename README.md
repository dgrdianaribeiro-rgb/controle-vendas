# Controle de Vendas e Cobranças

Painel de vendas, clientes, produtos, parcelas, pagamentos e contas a pagar — feito para acompanhar vendas de Boticário, Natura, Eudora e Avon.

Site principal: **https://gestao-de-compra.netlify.app** (Netlify). Lá os dados ficam num banco na nuvem (Netlify Blobs), protegidos por senha, e aparecem iguais em qualquer navegador ou celular. Cada alteração é salva sozinha e o app guarda uma cópia por dia (Ajustes → Cópias).

- `netlify/functions/dados.mts`: API `/api/status`, `/api/setup`, `/api/dados`, `/api/historico` (senha com PBKDF2, gravação com controle de versão por ETag).
- O site antigo no GitHub Pages continua funcionando só no navegador e tem o botão **Ajustes → Levar meus dados para a nuvem**.

Não suba dados reais de clientes neste repositório — ele é público. Guarde qualquer backup (`.json`) fora do controle de versão.
