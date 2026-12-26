/* Phone frame + Telegram chat pieces (marketing pages, login, and later the Telegram simulator in F9).
   Styles live in globals.css (.phone, .chat, .bubble, .kb, .sys). */
import { BatteryFull, ChevronLeft, EllipsisVertical, Signal, Wifi } from "lucide-react";
import { cn } from "cn";
import type { ReactNode } from "react";
import { BRAND } from "@contentbee/shared/brand";

export function Phone({ children, botName = BRAND.name, subtitle, interactive = false, className, screenClassName }: { children: ReactNode; botName?: string; subtitle?: string; /** Something inside can be pressed: a labelled group instead of an image. */ interactive?: boolean; className?: string; screenClassName?: string }) {
  return (
    <div className={cn("phone", className)} role={interactive ? "group" : "img"} aria-label={`Telegram chat with ${botName}`}>
      <div className={cn("screen", screenClassName)}>
        <span className="notch" aria-hidden />
        <div className="statusbar" aria-hidden>
          <span>10:00</span>
          <span className="flex items-center gap-1 [&_svg]:size-3.5">
            <Signal />
            <Wifi />
            <BatteryFull />
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2.5 border-b border-line bg-surface px-3 pt-1.5 pb-2.5" aria-hidden>
          <ChevronLeft className="size-[18px]" />
          <BotAvatar />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-bold">{botName}</div>
            {subtitle && <div className="truncate type-micro text-muted-foreground">{subtitle}</div>}
          </div>
          <EllipsisVertical className="size-4" />
        </div>
        <div className="chat-bg flex min-h-0 flex-1 flex-col justify-end overflow-hidden">
          <div className="chat">{children}</div>
        </div>
      </div>
    </div>
  );
}

/** The bot's picture in a drawn chat: the app icon in a circle. */
export function BotAvatar() {
  // eslint-disable-next-line @next/next/no-img-element -- a small SVG; there is nothing to optimise
  return <img src={BRAND.logo.app} alt="" width={34} height={34} className="size-[34px] shrink-0 rounded-full" />;
}

export function Bubble({ from = "bot", time, children, className }: { from?: "bot" | "me"; time?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("bubble", from, className)}>
      {children}
      {time && <div className="time">{time}</div>}
    </div>
  );
}

export function MediaBubble({ src, time, children, className }: { src: string; time?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("bubble bot media", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- generated data-URI art */}
      <img src={src} alt="" />
      <div className="cap">
        {children}
        {time && <div className="time">{time}</div>}
      </div>
    </div>
  );
}

export function SystemLine({ children }: { children: ReactNode }) {
  return <span className="sys">{children}</span>;
}

export type KeyboardButton = { label: string; wide?: boolean; hot?: boolean; tapped?: boolean; onClick?: () => void };

/** Telegram inline keyboard (buttons under a bot message). */
export function InlineKeyboard({ buttons, className }: { buttons: KeyboardButton[]; className?: string }) {
  return (
    <div className={cn("kb", className)}>
      {buttons.map((b) =>
        b.onClick ? (
          <button key={b.label} type="button" onClick={b.onClick} className={cn(b.wide && "wide", b.hot && "hot", b.tapped && "tapped")}>
            {b.label}
          </button>
        ) : (
          <span key={b.label} className={cn("grid place-items-center", b.wide && "wide", b.hot && "hot", b.tapped && "tapped")}>
            {b.label}
          </span>
        )
      )}
    </div>
  );
}
