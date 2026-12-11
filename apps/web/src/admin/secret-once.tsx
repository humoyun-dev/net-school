import { type ReactNode, useState } from 'react';
import { useT } from '../i18n/i18n.tsx';
import { Button } from '../ui/button.tsx';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../ui/dialog.tsx';

export function CopyButton(props: { text: string; label?: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => {
        // Clipboard yo'q yoki rad etilsa tugma holati o'zgarmaydi — matnni qo'lda belgilash mumkin.
        navigator.clipboard?.writeText(props.text).then(
          () => setCopied(true),
          () => {},
        );
      }}
    >
      {copied ? t('common.copied') : (props.label ?? t('common.copy'))}
    </Button>
  );
}

// Bir marta ko'rsatiladigan maxfiy qiymat (parol, token): faqat shu dialog ochiqligida xotirada turadi.
export function SecretOnce(props: { title: string; hint?: ReactNode; onClose: () => void; children: ReactNode }) {
  const t = useT();
  return (
    <Dialog open>
      {/* Qiymat qayta olinmaydi: fonga bosish yoki Escape yopmaydi, faqat "Yopish". */}
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[85dvh] w-[min(92vw,560px)] overflow-y-auto"
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogTitle>{props.title}</DialogTitle>
        <DialogDescription className="mt-1 font-medium text-warning">{t('secret.once')}</DialogDescription>
        {props.hint && <p className="mt-1 text-[12px] text-muted-foreground">{props.hint}</p>}
        <div className="mt-3 flex flex-col gap-2">{props.children}</div>
        <DialogFooter>
          <Button variant="secondary" onClick={props.onClose}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
