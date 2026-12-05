import { Fragment, useEffect, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { authApi } from "@/api/auth";
import { queryKeys } from "@/lib/queryKeys";
import { setLocale, useTranslation } from "@/i18n";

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

/**
 * Renders `children` again from scratch when the UI language changes.
 * Upstream pages read their text with the plain `t` function at render time
 * (ADR 0020), so nothing else tells them the language changed. Language
 * changes are rare (session load, Settings > Profile), and the query cache
 * lives above this point, so a remount only resets local UI state.
 */
export function LocaleRemount({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  return <Fragment key={i18n.language}>{children}</Fragment>;
}
