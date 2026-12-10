/**
 * Usuários no modo gatekey (só root): quem tem acesso a este site vive no GateKey. Aqui
 * se convida por e-mail, troca o papel, suspende, reativa e remove o acesso, sempre
 * pelo id do GateKey (quem nunca entrou no painel também aparece). Sem senhas: o Rubrica
 * não guarda nem reinicia senha neste modo.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { MailPlus, Trash2, UserCheck, UserX, X } from "lucide-react";
import { isRole, ROLE_LABELS, ROLES, type Role } from "../../convex/lib/roles";
import { api, type GateKeyUserRow, type InviteRow } from "../data/api";
import { useAction } from "../data/backend";
import { errorMessage } from "../editor/model";
import { PageHeader } from "../Layout";
import { Loading } from "../App";
import { toast } from "../lib/toast";
import { usePanel } from "../panel";
import { Button } from "../ui/button";
import { Alert, Badge, Input, Label, NativeSelect, Spinner } from "../ui/form";
import { ROLE_HELP } from "./roleHelp";

const ASSIGNABLE = ROLES.filter((r) => r !== "root");
const roleLabel = (role: string) => (isRole(role) ? ROLE_LABELS[role] : role);
const day = (ms: number) => new Date(ms).toLocaleDateString("pt-BR", { timeZone: "UTC" });

/** Carrega a lista e os convites (são actions, não queries: recarrega depois de cada ação). */
function useAccessList() {
  const list = useAction(api.users.gatekeyList);
  const invites = useAction(api.users.listInvites);
  const [data, setData] = useState<{ users: GateKeyUserRow[]; invites: InviteRow[] }>();
  const [error, setError] = useState<string>();
  const reload = useCallback(async () => {
    try {
      const [users, pending] = await Promise.all([list({}), invites({})]);
      setData({ users, invites: pending });
      setError(undefined);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [list, invites]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, reload };
}

function InviteForm({ onDone }: { onDone: () => void }) {
  const invite = useAction(api.users.gatekeyInvite);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Exclude<Role, "root">>("content-editor");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const result = await invite({ email, role });
      if (result.status === "granted") toast.success(`Acesso liberado para ${email.trim().toLowerCase()}.`);
      else if (result.emailSent) toast.success(`Convite enviado por e-mail para ${result.email}.`);
      else toast.success(`Convite criado para ${result.email}, mas o e-mail não pôde ser enviado. Avise a pessoa por outro canal.`);
      setEmail("");
      onDone();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="m-6 flex max-w-4xl flex-wrap items-end gap-3 rounded-lg border bg-card p-4" onSubmit={submit}>
      <div className="min-w-56 flex-1 space-y-1.5">
        <Label htmlFor="invite-email">E-mail do convite</Label>
        <Input id="invite-email" type="email" required placeholder="pessoa@exemplo.com" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="invite-role">Papel do convite</Label>
        <NativeSelect id="invite-role" className="w-auto" value={role} title={ROLE_HELP[role]} onChange={(e) => setRole(e.target.value as Exclude<Role, "root">)}>
          {ASSIGNABLE.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <Button type="submit" disabled={busy}>
        {busy ? <Spinner /> : <MailPlus />} Convidar
      </Button>
      <p className="basis-full text-xs text-muted-foreground">
        Quem já tem conta no GateKey recebe o acesso na hora; as demais pessoas recebem um convite por e-mail. {ROLE_HELP[role]} Root só quem administra o GateKey atribui.
      </p>
    </form>
  );
}

export function UsersGateKey() {
  const panel = usePanel();
  const { data, error, reload } = useAccessList();
  const setRole = useAction(api.users.gatekeySetRole);
  const suspend = useAction(api.users.gatekeySuspend);
  const reactivate = useAction(api.users.gatekeyReactivate);
  const remove = useAction(api.users.gatekeyRemove);
  const revoke = useAction(api.users.revokeInvite);

  async function run(task: () => Promise<unknown>, done: string) {
    try {
      await task();
      toast.success(done);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      await reload();
    }
  }

  return (
    <>
      <PageHeader title="Usuários" description="Quem entra no painel e o que cada um pode fazer. O acesso é gerido no GateKey." />
      <InviteForm onDone={reload} />
      {error && (
        <Alert variant="destructive" className="m-6 max-w-4xl">
          {error}
        </Alert>
      )}
      {!data && !error && <Loading />}
      {data && (
        <>
          <ul className="m-6 max-w-4xl divide-y rounded-lg border bg-card">
            {data.users.map((u) => {
              const self = u.userId !== null && u.userId === panel.me.userId;
              const who = u.email ?? u.name ?? "esta pessoa";
              return (
                <li key={u.gatekeyUserId} className={`flex flex-wrap items-center gap-3 px-4 py-3${u.suspended ? " opacity-70" : ""}`}>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {u.name ?? u.email} {self && <span className="text-xs text-muted-foreground">(você)</span>}
                      {u.suspended && <Badge variant="destructive">suspenso</Badge>}
                      {u.userId === null && <Badge variant="secondary">nunca entrou</Badge>}
                    </p>
                    {u.name && <p className="text-sm text-muted-foreground">{u.email}</p>}
                  </div>
                  <NativeSelect
                    aria-label={`Papel de ${who}`}
                    className="w-auto"
                    value={u.role ?? ""}
                    disabled={self}
                    title={self ? "Ninguém muda o próprio papel" : ROLE_HELP[u.role ?? "content-editor"]}
                    onChange={(e) => void run(() => setRole({ gatekeyUserId: u.gatekeyUserId, role: e.target.value as Role }), "Papel trocado.")}
                  >
                    {!u.role && <option value="">sem papel</option>}
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </NativeSelect>
                  {u.suspended ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Reativar ${who}`}
                      title="Reativar"
                      onClick={() => void run(() => reactivate({ gatekeyUserId: u.gatekeyUserId }), "Acesso reativado.")}
                    >
                      <UserCheck />
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Suspender ${who}`}
                      title="Suspender"
                      disabled={self}
                      onClick={() => {
                        if (!window.confirm(`Suspender ${who}? A pessoa sai do painel na hora. O papel fica guardado e você pode reativar depois.`)) return;
                        void run(() => suspend({ gatekeyUserId: u.gatekeyUserId }), "Acesso suspenso.");
                      }}
                    >
                      <UserX />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remover o acesso de ${who}`}
                    title="Remover o acesso"
                    disabled={self}
                    onClick={() => {
                      if (!window.confirm(`Remover o acesso de ${who} a este painel? A pessoa continua com a conta no GateKey e o histórico dela no site fica guardado. Para só bloquear por um tempo, prefira suspender.`)) return;
                      void run(() => remove({ gatekeyUserId: u.gatekeyUserId }), "Acesso removido.");
                    }}
                  >
                    <Trash2 />
                  </Button>
                </li>
              );
            })}
          </ul>
          {data.invites.length > 0 && (
            <section className="m-6 max-w-4xl space-y-2">
              <h2 className="text-sm font-semibold">Convites pendentes</h2>
              <ul className="divide-y rounded-lg border bg-card">
                {data.invites.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{i.email}</p>
                      <p className="text-sm text-muted-foreground">
                        {roleLabel(i.role)} · vale até {day(i.expiresAt)}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Revogar convite de ${i.email}`}
                      title="Revogar convite"
                      onClick={() => void run(() => revoke({ inviteId: i.id }), "Convite revogado.")}
                    >
                      <X />
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </>
  );
}
