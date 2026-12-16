/** Diálogo "Agendar publicação" (posts): data e hora, com o aviso do que vai junto. */
import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { can } from "../../convex/lib/roles";
import { usePanel } from "../panel";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Alert, Input, Label, Spinner } from "../ui/form";
import { defaultSchedule, fromLocalInput, scheduledLabel, scheduleProblem, toLocalInput } from "./schedule";

export function ScheduleDialog({
  current,
  onSchedule,
  onUnschedule,
  onClose,
}: {
  /** Horário já agendado, se houver. */
  current?: number;
  onSchedule: (at: number) => Promise<boolean>;
  onUnschedule: () => Promise<boolean>;
  onClose: () => void;
}) {
  const panel = usePanel();
  const [value, setValue] = useState(() => toLocalInput(current ?? defaultSchedule()));
  const [busy, setBusy] = useState<"schedule" | "cancel" | null>(null);
  const [touched, setTouched] = useState(false);
  const at = fromLocalInput(value);
  const problem = scheduleProblem(at);
  const publishesSite = can(panel.me.role, "publish");

  async function run(kind: "schedule" | "cancel") {
    setTouched(true);
    if (kind === "schedule" && problem) return;
    setBusy(kind);
    const ok = kind === "schedule" ? await onSchedule(at!) : await onUnschedule();
    setBusy(null);
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{current ? "Mudar o agendamento" : "Agendar publicação"}</DialogTitle>
          <DialogDescription>{current ? `Hoje: ${scheduledLabel(current)}.` : "O post continua rascunho até a hora marcada."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="agendar-quando">Data e hora (horário deste computador)</Label>
          <Input id="agendar-quando" type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={touched && !!problem} />
          {touched && problem && <p className="text-sm text-destructive">{problem}</p>}
        </div>
        <Alert>
          {publishesSite
            ? "Na hora marcada, o post vai ao ar e o site é publicado. As outras mudanças pendentes do painel vão junto."
            : "Na hora marcada, o post é liberado. Seu papel não publica o site: ele entra na próxima publicação e o dono do site é avisado."}
        </Alert>
        <DialogFooter>
          {current && (
            <Button variant="ghost" onClick={() => void run("cancel")} disabled={!!busy}>
              {busy === "cancel" && <Spinner />} Cancelar agendamento
            </Button>
          )}
          <Button onClick={() => void run("schedule")} disabled={!!busy}>
            {busy === "schedule" ? <Spinner /> : <CalendarClock />} {current ? "Mudar" : "Agendar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
