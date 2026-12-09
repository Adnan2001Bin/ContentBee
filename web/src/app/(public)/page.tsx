import Link from "next/link";
import { PublicPlaceholder } from "@/components/marketing/public-placeholder";
import { Button } from "@/components/ui/button";

export default function Landing() {
  return (
    <PublicPlaceholder
      title="Your AI social media teammate"
      lead="ContentBee researches, plans and creates your posts, asks for your OK, publishes through official platform APIs and learns from the results."
    >
      <div className="flex flex-wrap gap-3">
        <Button asChild size="lg">
          <Link href="/app">Open the demo</Link>
        </Button>
        <Button asChild size="lg" variant="ghost">
          <Link href="/dev/components">Component gallery</Link>
        </Button>
      </div>
    </PublicPlaceholder>
  );
}
