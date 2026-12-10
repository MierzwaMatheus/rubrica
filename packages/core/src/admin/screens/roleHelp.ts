import type { Role } from "../../convex/lib/roles";

/** O que cada papel pode fazer, em uma frase (telas de usuários). */
export const ROLE_HELP: Record<Role, string> = {
  root: "A agência: tudo, inclusive usuários, registros e configuração técnica.",
  admin: "Dono do site: todo o conteúdo e o comercial, sem gerenciar a agência.",
  "content-editor": "Páginas, coleções, textos e mídia.",
  "blog-editor": "Só o blog e a mídia.",
  "proposal-editor": "Só propostas.",
  comercial: "Propostas, contratos, pagamentos e contatos.",
};
