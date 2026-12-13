"use client";
/* Where a platform's own login page sends the owner back (/app/oauth/<platform>?code&state, or ?error=access_denied).
   It hands the answer to the connect flow that started the login and goes back to that page. */
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { registry } from "@contentbee/shared/platforms/registry";
import { recordLoginResult } from "./oauth-return";

export function OAuthReturnPage() {
  const { platform } = useParams<{ platform: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const [lost, setLost] = useState(false);
  const name = registry.has(platform) ? registry.manifest(platform).name : "the platform";

  useEffect(() => {
    const back = recordLoginResult(platform, new URLSearchParams(params.toString()));
    if (back) router.replace(back);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage is only readable after mount
    else setLost(true);
  }, [platform, params, router]);

  if (lost) {
    return (
      <div className="mx-auto max-w-[480px] py-16">
        <ErrorState title="This login didn't start here" body={`Start connecting ${name} again from Connected accounts. Nothing was connected.`} />
        <div className="mt-4 flex justify-center">
          <Button asChild variant="ink">
            <Link href="/app/accounts">Go to Connected accounts</Link>
          </Button>
        </div>
      </div>
    );
  }
  return (
    <p className="type-lead py-16 text-center" role="status">
      Finishing the connection with {name}…
    </p>
  );
}
