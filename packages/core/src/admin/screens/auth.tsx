/** Login, primeiro acesso, troca de senha e conta sem papel. */
import { useEffect, useState, type FormEvent } from "react";
import { KeyRound, LogIn } from "lucide-react";
import { api } from "../data/api";
import { useAction, useAuth, useBackend } from "../data/backend";
import { errorMessage } from "../editor/model";
import { hasPendingAuthResponse, takeReturnPath } from "../lib/returnTo";
import { useRouter } from "../lib/router";
import { toast } from "../lib/toast";
import { Button } from "../ui/button";
import { Alert, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label, Spinner } from "../ui/form";

function Centered({ children }: { children: React.ReactNode }) {
  return <main className="flex min-h-screen items-center justify-center bg-background p-4">{children}</main>;
}

/** Mensagem do login: o Convex Auth não diz se foi e-mail, senha ou bloqueio. */
function loginError(e: unknown): string {
  const msg = errorMessage(e);
  if (/TooManyFailedAttempts|rate/i.test(msg)) return "Muitas tentativas erradas. Aguarde alguns minutos ou peça para trocar a senha (npx create-rubrica senha).";
  return "E-mail ou senha incorretos.";
}

export function LoginScreen() {
  const auth = useAuth();
  const { demoCredentials } = useBackend();
  const [email, setEmail] = useState(demoCredentials?.email ?? "");
  const [password, setPassword] = useState(demoCredentials?.password ?? "");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await auth.signIn(email, password);
    } catch (err) {
      setError(loginError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Centered>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle as="h1" className="text-xl">Entrar no painel</CardTitle>
          <CardDescription>Use o e-mail e a senha que a agência ou o root criou para você.</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={submit}>
            {demoCredentials && (
              <Alert variant="warning">
                Demonstração: os dados ficam só neste navegador e voltam ao exemplo ao recarregar. Acesso já preenchido.
              </Alert>
            )}
            <div className="space-y-2">
              <Label htmlFor="login-email">E-mail</Label>
              <Input id="login-email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="login-password">Senha</Label>
              <Input id="login-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            {error && <Alert variant="destructive">{error}</Alert>}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? <Spinner /> : <LogIn />} Entrar
            </Button>
            <p className="text-xs text-muted-foreground">Esqueceu a senha? Quem tem acesso ao projeto troca com <code>npx create-rubrica senha</code>.</p>
          </form>
        </CardContent>
      </Card>
    </Centered>
  );
}

/** Ainda não há root: o primeiro usuário sai do `setup` do CLI (a senha não passa pelo site). */
export function FirstAccessScreen() {
  return (
    <Centered>
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle as="h1" className="text-xl">Primeiro acesso</CardTitle>
          <CardDescription>Este site ainda não tem um usuário administrador.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p>O primeiro usuário (o root, da agência) é criado pelo terminal, por quem tem acesso ao projeto. Na pasta do projeto, rode:</p>
          <pre className="rounded-md bg-muted p-3 font-mono text-sm">npx create-rubrica setup</pre>
          <p className="text-muted-foreground">
            Por segurança o painel não cria o root: se criasse, quem abrisse o site primeiro viraria administrador. Depois do setup, recarregue esta página e entre.
          </p>
        </CardContent>
      </Card>
    </Centered>
  );
}

export const PASSWORD_RULES = [
  { test: (p: string) => p.length >= 12, label: "12 caracteres ou mais" },
  { test: (p: string) => /[A-Z]/.test(p), label: "uma letra maiúscula" },
  { test: (p: string) => /[a-z]/.test(p), label: "uma letra minúscula" },
  { test: (p: string) => /[0-9]/.test(p), label: "um número" },
];

export function ChangePasswordForm({ onDone }: { onDone?: () => void }) {
  const change = useAction(api.users.changePassword);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const ok = PASSWORD_RULES.every((r) => r.test(password)) && password === confirm;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ok) return;
    setBusy(true);
    setError(undefined);
    try {
      await change({ newPassword: password });
      toast.success("Senha trocada.");
      setPassword("");
      setConfirm("");
      onDone?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      <div className="space-y-2">
        <Label htmlFor="new-password">Nova senha</Label>
        <Input id="new-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby="password-rules" />
        <ul id="password-rules" className="space-y-0.5 text-xs">
          {PASSWORD_RULES.map((r) => (
            <li key={r.label} className={r.test(password) ? "text-success" : "text-muted-foreground"}>
              {r.test(password) ? "✓" : "•"} {r.label}
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-2">
        <Label htmlFor="confirm-password">Repita a senha</Label>
        <Input id="confirm-password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-invalid={confirm !== "" && confirm !== password} />
        {confirm !== "" && confirm !== password && <p className="text-xs text-destructive">As senhas não são iguais.</p>}
      </div>
      {error && <Alert variant="destructive">{error}</Alert>}
      <Button type="submit" disabled={!ok || busy}>
        {busy ? <Spinner /> : <KeyRound />} Trocar senha
      </Button>
    </form>
  );
}

export function ChangePasswordScreen({ forced }: { forced?: boolean }) {
  const auth = useAuth();
  return (
    <Centered>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle as="h1" className="text-xl">Crie a sua senha</CardTitle>
          <CardDescription>{forced ? "Você entrou com uma senha temporária. Troque-a para continuar." : "Troque a sua senha."}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ChangePasswordForm />
          <Button variant="ghost" size="sm" onClick={() => auth.signOut()}>
            Sair
          </Button>
        </CardContent>
      </Card>
    </Centered>
  );
}

/** Modo gatekey, sem login: um botão só. A senha e o cadastro ficam no GateKey. */
export function GateKeyLoginScreen() {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);
  const shown = error ?? auth.loginError ?? null;

  async function enter() {
    setBusy(true);
    setError(null);
    try {
      await auth.login?.();
    } catch (err) {
      setError({ message: errorMessage(err) });
      setBusy(false);
    }
  }

  return (
    <Centered>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle as="h1" className="text-xl">Entrar no painel</CardTitle>
          <CardDescription>O acesso é feito pelo GateKey, com a conta que você usa nos sites e apps desta equipe.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {shown && (
            <Alert variant="destructive">
              <div>
                <p>{shown.message}</p>
                {shown.code && <p className="mt-1 text-xs opacity-80">Código: {shown.code}</p>}
              </div>
            </Alert>
          )}
          <Button className="w-full" disabled={busy} onClick={() => void enter()}>
            {busy ? <Spinner /> : <LogIn />} {busy ? "Abrindo o GateKey…" : "Entrar com GateKey"}
          </Button>
        </CardContent>
      </Card>
    </Centered>
  );
}

/**
 * Volta do GateKey (`/admin/callback`). O SDK troca o `code` e limpa a URL: navegar antes
 * disso (login silencioso sem sessão no GateKey) deixaria a tela presa em "Entrando…".
 */
export function GateKeyCallback() {
  const auth = useAuth();
  const { navigate } = useRouter();
  const [to] = useState(takeReturnPath);
  const [handled, setHandled] = useState(() => !hasPendingAuthResponse());

  useEffect(() => {
    if (handled) return;
    const timer = setInterval(() => {
      if (!hasPendingAuthResponse()) setHandled(true);
    }, 100);
    return () => clearInterval(timer);
  }, [handled]);

  const leaveTo = auth.isAuthenticated ? to : auth.loginError ? "/admin" : handled && auth.sdkStatus === "unauthenticated" ? to : null;
  useEffect(() => {
    if (leaveTo) navigate(leaveTo, { replace: true, force: true });
  }, [leaveTo, navigate]);

  return (
    <div className="flex min-h-[40vh] items-center justify-center gap-3 p-6 text-sm text-muted-foreground" role="status">
      <Spinner /> Entrando…
    </div>
  );
}

export function NoRoleScreen({ suspended = false, gatekey = false }: { suspended?: boolean; gatekey?: boolean }) {
  const auth = useAuth();
  if (gatekey) {
    return (
      <Centered>
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle as="h1" className="text-xl">Sem acesso</CardTitle>
            <CardDescription>Sem acesso a este painel. Peça a quem administra o site.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" onClick={() => auth.signOut()}>
              Sair
            </Button>
          </CardContent>
        </Card>
      </Centered>
    );
  }
  return (
    <Centered>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle as="h1" className="text-xl">{suspended ? "Acesso suspenso" : "Sem acesso"}</CardTitle>
          <CardDescription>
            {suspended
              ? "Seu acesso ao painel foi suspenso. Para voltar, fale com o root do site."
              : "Sua conta existe, mas não tem papel no painel. Peça ao root do site para dar um papel a você."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={() => auth.signOut()}>
            Sair
          </Button>
        </CardContent>
      </Card>
    </Centered>
  );
}
