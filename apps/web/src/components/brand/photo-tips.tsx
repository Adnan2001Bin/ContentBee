/* (A8 re-test 3) A short, calm tip by a product's photo upload: what photos make the best posts. The words come from
   the language registry in the interface language (shared `photoTipsFor`), never written here. */
import { Lightbulb } from "lucide-react";
import { cn } from "cn";
import { useId } from "react";
import { languages } from "@contentbee/shared/markets/languages";
import { photoTipsFor } from "@contentbee/shared/rules/photo-tips";
import type { ProductKind } from "@contentbee/shared/types";

/** The interface language (the first translated one; the interface has one for now, specs/product/markets.md). */
const uiLanguage = () => languages.uiLanguages()[0]?.code;

/** `kind` (BT1): a software business gets the tips for screenshots. */
export function PhotoTips({ lang = uiLanguage(), kind, className }: { lang?: string; kind?: ProductKind; className?: string }) {
  const id = useId();
  const tips = photoTipsFor(lang, kind);
  return (
    <div className={cn("flex items-start gap-1.5 text-xs text-muted-foreground", className)} data-testid="photo-tips">
      <Lightbulb className="mt-px size-3.5 shrink-0" aria-hidden />
      <div>
        <span id={id} className="font-semibold text-ink-2">{tips.title}</span>
        <span aria-hidden>: </span>
        <ul aria-labelledby={id} className="inline">
          {tips.items.map((t, i) => <li key={t} className="inline">{t}{i < tips.items.length - 1 && <span aria-hidden> · </span>}</li>)}
        </ul>
      </div>
    </div>
  );
}
