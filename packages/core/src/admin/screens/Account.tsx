/** Minha conta: dados de quem está logado e troca de senha (ou, no GateKey, o link da conta). */
import { ExternalLink } from "lucide-react";
import { ROLE_LABELS } from "../../convex/lib/roles";
import { useAuth } from "../data/backend";
import { PageHeader } from "../Layout";
import { usePanel } from "../panel";
import { Button } from "../ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/form";
import { ChangePasswordForm } from "./auth";

export default function Account() {
  const { me } = usePanel();
  const auth = useAuth();
  const gatekey = auth.mode === "gatekey";
  return (
    <>
      <PageHeader title="Minha conta" description={`${me.email ?? ""} · ${ROLE_LABELS[me.role]}`} />
      <div className="max-w-xl p-6">
        {gatekey ? (
          <Card>
            <CardHeader>
              <CardTitle>Conta no GateKey</CardTitle>
              <CardDescription>Você entra no painel pelo GateKey. Senha, dados e sessões da conta ficam lá.</CardDescription>
            </CardHeader>
            <CardContent>
              {auth.accountUrl && (
                <Button asChild variant="outline">
                  <a href={auth.accountUrl} target="_blank" rel="noreferrer">
                    <ExternalLink /> Gerenciar minha conta no GateKey
                  </a>
                </Button>
              )}
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Trocar senha</CardTitle>
              <CardDescription>A senha nova vale no próximo login. As sessões abertas continuam.</CardDescription>
            </CardHeader>
            <CardContent>
              <ChangePasswordForm />
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
