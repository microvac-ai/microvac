import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { authApi } from "@/api/auth";
import { queryKeys } from "@/lib/queryKeys";
import { setLocale } from "@/i18n";

/**
 * Applies the signed-in account's stored UI language once the session
 * loads, or re-applies the browser default when the account has no
 * explicit choice (`locale: null`). Renders nothing. See ADR 0020.
 *
 * Runs once per session load/change; a user who edits the language in
 * Settings > Profile applies it immediately there (`setLocale`) and this
 * effect then agrees with the saved value on the next session refetch.
 */
export function LocaleGate() {
  const { data: session } = useQuery({
    queryKey: queryKeys.auth.session,
    queryFn: () => authApi.getSession(),
  });

  const locale = session?.user.locale ?? null;

  useEffect(() => {
    if (session === undefined) return;
    setLocale(locale);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, locale]);

  return null;
}
