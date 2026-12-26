"use client";
/* Component gallery: every base component in every state, light and dark (dev only). */
import { Plus, Sparkles, TriangleExclamationPoint } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PlatformChip, PlatformIcon, PlatformStack } from "@/components/platform/platform-icon";
import { POST_STATUS_META, ResearchLabel, StatusBadge } from "@/components/post/status-badge";
import { Badge, Count } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, Well } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, Avatar, Chip, Kbd, Logo, Meter } from "@/components/ui/misc";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, BerryLoader } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { PostStatus } from "@contentbee/shared/types";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";

const BUTTONS = ["primary", "ink", "ghost", "quiet", "danger", "danger-ghost", "ok", "link"] as const;
const TONES = ["neutral", "brand", "solid-brand", "spark", "ok", "info", "warn", "danger", "ai", "teal", "slate"] as const;

export default function ComponentsGallery() {
  const [picked, setPicked] = useState<PlatformId[]>(["facebook"]);
  const [on, setOn] = useState(true);
  const platforms = registry.list();
  return (
    <main id="main" className="mx-auto flex max-w-[1100px] flex-col gap-8 px-6 py-10">
      <header className="flex items-center justify-between">
        <Logo />
        <Button asChild variant="ghost" size="sm">
          <Link href="/app">Open the app</Link>
        </Button>
      </header>
      <h1 className="type-page-title">Component gallery</h1>

      <Gallery title="Type">
        <p className="type-display-l">Display L</p>
        <p className="type-h2">Heading 2</p>
        <p className="type-section-title">Section title</p>
        <p className="type-body">Body text: plain words, short sentences.</p>
        <p className="type-small text-muted-foreground">Small muted text</p>
        <p className="type-eyebrow">Eyebrow</p>
        <p className="type-kpi">12.4k</p>
      </Gallery>

      <Gallery title="Buttons">
        <div className="flex flex-wrap items-center gap-2">
          {BUTTONS.map((v) => (
            <Button key={v} variant={v}>
              {v}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm">
            <Plus /> Small
          </Button>
          <Button>Medium</Button>
          <Button size="lg">Large</Button>
          <Button size="xl">Extra large</Button>
          <Button loading>Saving</Button>
          <Button disabled>Disabled</Button>
          <Button size="icon" variant="ghost" aria-label="Add">
            <Plus />
          </Button>
        </div>
      </Gallery>

      <Gallery title="Badges and counts">
        <div className="flex flex-wrap gap-2">
          {TONES.map((t) => (
            <Badge key={t} tone={t} dot>
              {t}
            </Badge>
          ))}
          <Count>3</Count>
          <Count danger>2</Count>
          <Count quiet>9</Count>
        </div>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(POST_STATUS_META) as PostStatus[]).map((s) => (
            <StatusBadge key={s} status={s} />
          ))}
          <StatusBadge status="review" changesRequested />
        </div>
        <div className="flex flex-wrap gap-2">
          <ResearchLabel kind="verified" />
          <ResearchLabel kind="estimated" />
          <ResearchLabel kind="ai" />
        </div>
      </Gallery>

      <Gallery title="Platforms (from the registry)">
        <div className="flex flex-wrap items-center gap-2">
          {platforms.map((p) => (
            <PlatformIcon key={p.id} id={p.id} size="lg" />
          ))}
          <PlatformStack ids={registry.enabled().map((p) => p.id)} size="md" />
        </div>
        <div className="flex flex-wrap gap-2">
          {platforms.map((p) => (
            <PlatformChip key={p.id} id={p.id} selected={picked.includes(p.id)} onToggle={(id) => setPicked((x) => (x.includes(id) ? x.filter((i) => i !== id) : [...x, id]))} />
          ))}
        </div>
      </Gallery>

      <Gallery title="Inputs">
        <div className="grid max-w-md gap-2">
          <Label htmlFor="g-name">Business name</Label>
          <Input id="g-name" placeholder="e.g. Sunny Bakes" />
        </div>
        <div className="flex items-center gap-3">
          <Switch id="g-sw" checked={on} onCheckedChange={setOn} />
          <Label htmlFor="g-sw">Autopilot</Label>
          <Kbd>Ctrl K</Kbd>
        </div>
        <div className="flex flex-wrap gap-2">
          <Chip>Chip</Chip>
          <Chip selected>Selected</Chip>
          <Chip tone="ai">
            <Sparkles /> AI idea
          </Chip>
          <Chip soon>Coming soon</Chip>
        </div>
        <Tabs defaultValue="a">
          <TabsList>
            <TabsTrigger value="a">Overview</TabsTrigger>
            <TabsTrigger value="b">Posts</TabsTrigger>
          </TabsList>
          <TabsContent value="a">Tab content</TabsContent>
          <TabsContent value="b">Posts content</TabsContent>
        </Tabs>
        <Tabs defaultValue="w">
          <TabsList variant="seg">
            <TabsTrigger value="m">Month</TabsTrigger>
            <TabsTrigger value="w">Week</TabsTrigger>
            <TabsTrigger value="l">List</TabsTrigger>
          </TabsList>
        </Tabs>
      </Gallery>

      <Gallery title="Feedback">
        <Alert tone="warn" icon={<TriangleExclamationPoint />}>
          Your Instagram login expires in 5 days.
        </Alert>
        <Alert tone="info">Posts publish in the workspace time zone.</Alert>
        <Meter value={64} label="Usage" />
        <div className="flex items-center gap-4">
          <Avatar name="Ana" initials="AN" color="#7A4FD8" />
          <BerryLoader />
          <Skeleton className="h-4 w-40" />
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <EmptyState title="Nothing here yet" body="One sentence on what to do next." action={<Button size="sm">Do it</Button>} />
          </Card>
          <Card>
            <ErrorState onRetry={() => undefined} />
          </Card>
        </div>
        <Well>Sunken well</Well>
      </Gallery>
    </main>
  );
}

function Gallery({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <div className="flex flex-col gap-4">{children}</div>
    </Card>
  );
}
