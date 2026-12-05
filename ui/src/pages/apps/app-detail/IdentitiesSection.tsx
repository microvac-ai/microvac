import { t as T } from "@/i18n";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Building2, Loader2, Lock, RefreshCw, TriangleAlert, UserRound } from "lucide-react";
import type {
  ConnectionAudienceMember,
  ConnectionGrant,
  ConnectionGrantsResponse,
  ToolConnectionCredentialPolicy,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Identity } from "@/components/Identity";
import { GithubIcon } from "@/components/icons/github-icon";
import { Skeleton } from "@/components/ui/skeleton";
import { InlineBanner } from "@/components/InlineBanner";
import { MemberMultiSelect } from "@/components/MemberMultiSelect";
import { RadioCardGroup } from "@/components/ui/radio-card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Link } from "@/lib/router";
import { brandChipBadge } from "@/lib/status-colors";
import { agentUrl, cn } from "@/lib/utils";
import {
  audienceUserIds,
  grantAccountLabel,
  grantStatusLabel,
  grantStatusTone,
  memberLabel,
  organizationGrant,
  personalGrantFor,
  type GrantStatusTone,
} from "../connection-identity";
import { ANALYTICS_MASK_CLASS } from "@/lib/analytics/privacy";

/** Section labels on the connection page match the plugin page: a quiet line over one grouped surface. */
const GROUP_LABEL = "px-4 text-sm text-muted-foreground";

const STATUS_CHIP: Record<GrantStatusTone, string> = {
  connected: brandChipBadge.green,
  attention: brandChipBadge.amber,
  inactive: brandChipBadge.gray,
  missing: brandChipBadge.gray,
};

function StatusText({ status }: { status: ConnectionGrant["status"] | null }) {
  const tone = grantStatusTone(status);
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium",
        STATUS_CHIP[tone],
      )}
    >
      {grantStatusLabel(status)}
    </span>
  );
}

/**
 * Fixed identity for the connection Setup tab.
 *
 * The chosen personal/organization type comes from the connection policy and
 * the alternative is not rendered after setup. Every action is rendered from
 * a server capability — a policy-forbidden action is absent rather than
 * disabled, so a viewer sees the same legible state with no controls at all.
 */
export function IdentitiesSection({
  appName,
  credentialPolicy,
  ownerUserId,
  connectedUser,
  dedicatedAgent,
  grantsQuery,
  loading,
  error,
  onConnectAsMe,
  onConnectOrganization,
  onConnectAgent,
  onRefreshAccess,
  refreshAccessPending = false,
  onReplaceAudience,
  connectPending,
  audiencePending,
  audienceError,
  audienceGrantId,
  onOpenAudience,
  onCloseAudience,
}: {
  appName: string;
  credentialPolicy: ToolConnectionCredentialPolicy;
  ownerUserId: string | null;
  connectedUser: { label: string; image: string | null } | null;
  dedicatedAgent: { id: string; name: string; urlKey?: string | null } | null;
  grantsQuery: ConnectionGrantsResponse | undefined;
  loading: boolean;
  error: boolean;
  onConnectAsMe: () => void;
  onConnectOrganization: () => void;
  onConnectAgent: (agentId: string) => void;
  onRefreshAccess?: () => void;
  refreshAccessPending?: boolean;
  onReplaceAudience: (grant: ConnectionGrant, memberUserIds: string[]) => void;
  connectPending: boolean;
  audiencePending: boolean;
  audienceError: string | null;
  /**
   * The audience dialog is controlled by the page, not this section: a save that
   * the server rejects has to keep the dialog open with the selection intact,
   * which only the mutation's outcome knows.
   */
  audienceGrantId: string | null;
  onOpenAudience: (grantId: string) => void;
  onCloseAudience: () => void;
}) {
  const grants = grantsQuery?.grants ?? [];
  const capabilities = grantsQuery?.capabilities;
  const currentUserId = grantsQuery?.currentUserId ?? null;
  const members = grantsQuery?.members ?? [];
  const orgGrant = useMemo(() => organizationGrant(grants), [grants]);
  const myGrant = useMemo(() => personalGrantFor(grants, currentUserId), [grants, currentUserId]);
  const personalGrant = useMemo(() => {
    const personalGrants = grants.filter((grant) => grant.kind === "user");
    return personalGrants.find((grant) => grant.subjectUserId === ownerUserId)
      ?? myGrant
      ?? personalGrants.find((grant) => grant.status === "active")
      ?? personalGrants[0]
      ?? null;
  }, [grants, myGrant, ownerUserId]);
  const agentGrant = useMemo(
    () => grants.find((grant) => grant.kind === "agent" && grant.subjectAgentId === dedicatedAgent?.id)
      ?? grants.find((grant) => grant.kind === "agent")
      ?? null,
    [dedicatedAgent?.id, grants],
  );
  const personalSubjectLabel = memberLabel(
    members,
    personalGrant?.subjectUserId ?? ownerUserId ?? currentUserId,
  );
  const usesPersonalIdentity = credentialPolicy === "per_user"
    || (credentialPolicy === "per_user_with_fallback" && Boolean(myGrant));
  const audienceGrant = audienceGrantId
    ? grants.find((grant) => grant.id === audienceGrantId) ?? null
    : null;

  if (loading) {
    return (
      <section className="flex flex-col gap-3" aria-busy="true">
        <IdentitiesHeading />
        <Skeleton className="h-14 w-full rounded-2xl" />
      </section>
    );
  }

  if (error) {
    return (
      <section className="flex flex-col gap-3">
        <IdentitiesHeading />
        <InlineBanner tone="warning" compact>
          {T("pages.apps.appDetail.IdentitiesSection.weCouldnTLoad")}
        </InlineBanner>
      </section>
    );
  }

  if (credentialPolicy === "per_agent") {
    const github = agentGrant?.providerTenant?.github;
    return (
      <section className="flex flex-col gap-3">
        <h2 className={GROUP_LABEL}>{T("pages.apps.appDetail.IdentitiesSection.githubIdentity")}</h2>
        <p className="px-4 text-sm text-muted-foreground">{T("pages.apps.appDetail.IdentitiesSection.thisAgentUsesThis")}</p>
        <IdentityRow
          title={github ? <span className={ANALYTICS_MASK_CLASS}>@{github.login}</span> : T("pages.apps.appDetail.IdentitiesSection.dedicatedGithubAccount")}
          status={agentGrant?.status ?? null}
          detail={dedicatedAgent ? (
            <Link
              to={agentUrl(dedicatedAgent)}
              className="transition-colors hover:text-foreground hover:underline"
            >
              {T("pages.apps.appDetail.IdentitiesSection.usedOnlyByName", { name: dedicatedAgent.name })}
            </Link>
          ) : T("pages.apps.appDetail.IdentitiesSection.dedicatedToOneAgent")}
          actions={!agentGrant && dedicatedAgent && capabilities?.canConfigure ? (
            <Button size="sm" disabled={connectPending} onClick={() => onConnectAgent(dedicatedAgent.id)}>
              {connectPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
              {T("pages.apps.appDetail.IdentitiesSection.connectDedicatedAccount")}
            </Button>
          ) : null}
        />
        {github ? <GitHubConnectionSummary grant={agentGrant} onRefreshAccess={onRefreshAccess} refreshPending={refreshAccessPending} /> : null}
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-3">
      <IdentitiesHeading />

      <HumanAccessCards
        personal={usesPersonalIdentity}
        restricted={!usesPersonalIdentity && Boolean(orgGrant?.members?.length)}
        connectedName={usesPersonalIdentity ? personalSubjectLabel ?? connectedUser?.label ?? null : null}
        connectedImage={usesPersonalIdentity ? connectedUser?.image ?? null : null}
        status={(usesPersonalIdentity ? personalGrant : orgGrant)?.status ?? null}
        canEditAudience={orgGrant?.capabilities?.canEditAudience ?? false}
        onChooseAll={() => {
          if (orgGrant) onReplaceAudience(orgGrant, []);
        }}
        onChooseSelected={() => {
          if (orgGrant) onOpenAudience(orgGrant.id);
        }}
      />

      {(usesPersonalIdentity ? personalGrant : orgGrant)?.providerTenant?.github ? (
        <GitHubConnectionSummary
          grant={(usesPersonalIdentity ? personalGrant : orgGrant)!}
          onRefreshAccess={onRefreshAccess}
          refreshPending={refreshAccessPending}
        />
      ) : null}

      <div>
        {usesPersonalIdentity ? (
          personalGrant ? null : (
            <IdentityRow
              id="personal-identity"
              title={T("pages.apps.appDetail.IdentitiesSection.personalAccount")}
              status={null}
              detail={T("pages.apps.appDetail.IdentitiesSection.personalIdentity")}
              actions={capabilities?.canConnectAsCurrentUser ? (
                  <Button size="sm" disabled={connectPending} onClick={onConnectAsMe}>
                    {connectPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                    {T("pages.apps.appDetail.IdentitiesSection.connectAsMe")}
                  </Button>
                ) : null}
            />
          )
        ) : (
          orgGrant ? (
            orgGrant.capabilities?.canEditAudience ? (
              <div className="flex justify-end px-4">
                  <Button size="sm" variant="outline" onClick={() => onOpenAudience(orgGrant.id)}>
                    {T("pages.apps.appDetail.IdentitiesSection.manageAccess")}
                  </Button>
              </div>
            ) : null
          ) : (
            <IdentityRow
              title={T("pages.apps.appDetail.IdentitiesSection.organizationAccount")}
              status={null}
              detail={T("pages.apps.appDetail.IdentitiesSection.organizationIdentity")}
              actions={capabilities?.canCreateOrganizationGrant ? (
                  <Button size="sm" disabled={connectPending} onClick={onConnectOrganization}>
                    {T("pages.apps.appDetail.IdentitiesSection.connectOrganizationIdentity")}
                  </Button>
                ) : null}
            />
          )
        )}
      </div>

      {audienceGrant ? (
        <AudienceDialog
          appName={appName}
          grant={audienceGrant}
          members={members}
          pending={audiencePending}
          error={audienceError}
          onCancel={onCloseAudience}
          onSave={(memberUserIds) => onReplaceAudience(audienceGrant, memberUserIds)}
        />
      ) : null}

    </section>
  );
}

function GitHubConnectionSummary({
  grant,
  onRefreshAccess,
  refreshPending,
}: {
  grant: ConnectionGrant;
  onRefreshAccess?: () => void;
  refreshPending: boolean;
}) {
  const github = grant.providerTenant?.github;
  if (!github) return null;
  const configurationUrl = github.appSlug
    ? `https://github.com/apps/${encodeURIComponent(github.appSlug)}/installations/new`
    : /^https:\/\/github\.com\/apps\/[a-z0-9-]+\/installations\/new$/.test(github.installationUrl ?? "")
      ? github.installationUrl
      : null;
  const repositoryWarning = github.repositorySelection === "all"
    ? T("pages.apps.appDetail.IdentitiesSection.allCurrentAndFuture")
    : github.repositorySelection === "mixed"
      ? T("pages.apps.appDetail.IdentitiesSection.mixedAccessScopeVaries")
      : null;
  const repositorySummary = github.repositorySelection === "none"
    ? T("pages.apps.appDetail.IdentitiesSection.noRepositoriesSelected")
    : `${github.repositoryCount} selected ${github.repositoryCount === 1 ? T("words.repository") : T("words.repositories")}`;
  return (
    <div className="divide-y divide-border overflow-hidden rounded-2xl bg-muted/50">
      <div className="flex min-h-11 items-center justify-between gap-4 px-4 py-2">
        <div className="text-sm text-muted-foreground">{T("pages.apps.appDetail.IdentitiesSection.githubAccount")}</div>
        <a className={cn("truncate text-sm text-foreground hover:underline", ANALYTICS_MASK_CLASS)} href={`https://github.com/${encodeURIComponent(github.login)}`} target="_blank" rel="noreferrer">
          @{github.login}
        </a>
      </div>
      <div className="space-y-3 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-medium text-foreground">{T("pages.apps.appDetail.IdentitiesSection.repositories")}</div>
            {repositoryWarning ? (
              <div
                role="note"
                className="mt-1 inline-flex h-6 items-center gap-1.5 rounded-md bg-(--status-task-todo)/15 px-2 text-xs text-(--status-task-icon-todo)"
              >
                <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {repositoryWarning}
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">{repositorySummary}</div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {onRefreshAccess && configurationUrl ? (
              <Button size="icon-sm" variant="ghost" aria-label={T("pages.apps.appDetail.IdentitiesSection.refreshAccess")} title={T("pages.apps.appDetail.IdentitiesSection.refreshAccess")} disabled={refreshPending} onClick={onRefreshAccess}>
                {refreshPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
              </Button>
            ) : null}
            {configurationUrl ? (
              <Button asChild size="sm" variant="outline">
                <a href={configurationUrl} target="_blank" rel="noreferrer">{T("pages.apps.appDetail.IdentitiesSection.addMoreReposOn")}</a>
              </Button>
            ) : onRefreshAccess ? (
              <Button size="sm" variant="outline" disabled={refreshPending} onClick={onRefreshAccess}>
                {refreshPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
                {T("pages.apps.appDetail.IdentitiesSection.loadGithubConfiguration")}
              </Button>
            ) : null}
          </div>
        </div>
        {github.repositories ? (
          github.repositories.length ? <ul aria-label={T("pages.apps.appDetail.IdentitiesSection.accessibleGithubRepositories")} tabIndex={0} className={cn("max-h-(--sz-github-repository-list) space-y-2 overflow-y-auto text-sm", ANALYTICS_MASK_CLASS)}>
            {github.repositories.map((repository) => (
              <li key={repository.id}>
                <a className="flex items-center gap-2 text-muted-foreground hover:underline" href={`https://github.com/${repository.fullName.split("/").map(encodeURIComponent).join("/")}`} target="_blank" rel="noreferrer">
                  <GithubIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="break-all">{repository.fullName}</span>
                  {repository.private === true ? <Lock className="h-3 w-3 shrink-0" role="img" aria-label={T("pages.apps.appDetail.IdentitiesSection.privateRepository")} /> : null}
                </a>
              </li>
            ))}
          </ul> : <p role="status" className="text-sm text-muted-foreground">
            {T("pages.apps.appDetail.IdentitiesSection.noAccessibleRepositories")}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">{T("pages.apps.appDetail.IdentitiesSection.refreshAccessToLoad")}</p>
        )}
        {configurationUrl ? <p className="text-xs text-muted-foreground">
          {T("pages.apps.appDetail.IdentitiesSection.missingAnOrganizationOr")} <a href={configurationUrl} target="_blank" rel="noreferrer" className="text-foreground hover:underline">{T("pages.apps.appDetail.IdentitiesSection.configureAccessOnGithub")}</a>{T("pages.apps.appDetail.IdentitiesSection.thenRefreshThisList")}
        </p> : null}
      </div>
    </div>
  );
}

function IdentitiesHeading() {
  return <h2 className={GROUP_LABEL}>{T("pages.apps.appDetail.IdentitiesSection.whichHumansCanUse")}</h2>;
}

function HumanAccessCards({
  personal,
  restricted,
  connectedName,
  connectedImage,
  status,
  canEditAudience,
  onChooseAll,
  onChooseSelected,
}: {
  personal: boolean;
  restricted: boolean;
  connectedName: string | null;
  connectedImage: string | null;
  status: ConnectionGrant["status"] | null;
  canEditAudience: boolean;
  onChooseAll: () => void;
  onChooseSelected: () => void;
}) {
  return (
    <div className="space-y-3">
      <RadioCardGroup
        ariaLabel={T("pages.apps.appDetail.IdentitiesSection.whichHumansCanUse2")}
        value={personal ? "personal" : restricted ? "selected" : "company"}
        className="*:rounded-2xl sm:grid-cols-2"
        onValueChange={(next) => {
          if (!canEditAudience || personal) return;
          if (next === "company") onChooseAll();
          if (next === "selected") onChooseSelected();
        }}
        options={personal ? [
          {
            value: "personal",
            title: T("pages.apps.appDetail.IdentitiesSection.justMe"),
            description: T("pages.apps.appDetail.IdentitiesSection.onlyYouCanUse"),
            icon: <UserRound className="h-4 w-4" />,
          },
        ] : [
          {
            value: "selected",
            title: T("pages.apps.appDetail.IdentitiesSection.humansIPick"),
            description: T("pages.apps.appDetail.IdentitiesSection.onlySelectedPeopleIn"),
            icon: <UserRound className="h-4 w-4" />,
            disabled: !canEditAudience,
          },
          {
            value: "company",
            title: T("pages.apps.appDetail.IdentitiesSection.anyHumanInThe"),
            description: T("pages.apps.appDetail.IdentitiesSection.anyoneInYourCompany"),
            icon: <Building2 className="h-4 w-4" />,
            disabled: !canEditAudience,
          },
        ]}
      />
      {connectedName && status !== null ? (
        <div className="flex flex-wrap items-center gap-2 px-4">
          <Identity name={connectedName} avatarUrl={connectedImage} className={ANALYTICS_MASK_CLASS} />
          {status === "active" ? null : <StatusText status={status} />}
        </div>
      ) : null}
    </div>
  );
}

function IdentityRow({
  id,
  title,
  status,
  detail,
  actions,
}: {
  id?: string;
  title: ReactNode;
  status: ConnectionGrant["status"] | null;
  detail: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div id={id} className="flex flex-col gap-4 rounded-2xl bg-muted/50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-foreground">{title}</span>
          {status === "active" ? null : <StatusText status={status} />}
        </div>
        {detail ? <div className="mt-0.5 text-xs text-muted-foreground">{detail}</div> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
    </div>
  );
}

/**
 * "Who can use this identity" (PAP-17835 Surface C). Scope is a two-option
 * radio: all organization members, persisted as no audience members, or a
 * selected set. The dialog stays open on a denial so the selection survives.
 */
export function AudienceDialog({
  appName,
  grant,
  members,
  pending,
  error,
  onCancel,
  onSave,
}: {
  appName: string;
  grant: ConnectionGrant;
  members: ConnectionAudienceMember[];
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (memberUserIds: string[]) => void;
}) {
  const initialSelection = useMemo(() => audienceUserIds(grant), [grant]);
  const [scope, setScope] = useState<"all" | "selected">(initialSelection.size === 0 ? "all" : "selected");
  const [selected, setSelected] = useState<Set<string>>(initialSelection);

  useEffect(() => {
    setSelected(initialSelection);
    setScope(initialSelection.size === 0 ? "all" : "selected");
  }, [initialSelection]);

  const canSave = scope === "all" || selected.size > 0;

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <DialogContent className={ANALYTICS_MASK_CLASS}>
        <DialogHeader>
          <DialogTitle>{T("pages.apps.appDetail.IdentitiesSection.whoCanUseThis")}</DialogTitle>
          <DialogDescription className={ANALYTICS_MASK_CLASS}>
            {grantAccountLabel(grant)} · {appName}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <RadioCardGroup
            ariaLabel={T("pages.apps.appDetail.IdentitiesSection.whoCanUseThis")}
            value={scope}
            onValueChange={(next) => setScope(next as "all" | "selected")}
            options={[
              {
                value: "all",
                title: T("pages.apps.appDetail.IdentitiesSection.allOrganizationMembers"),
                description: T("pages.apps.appDetail.IdentitiesSection.anyoneInThisOrganization"),
              },
              {
                value: "selected",
                title: T("pages.apps.appDetail.IdentitiesSection.selectedMembers"),
                description: T("pages.apps.appDetail.IdentitiesSection.onlyThePeopleYou"),
              },
            ]}
          />

          {scope === "selected" ? (
            <MemberMultiSelect
              members={members.map((member) => ({
                userId: member.userId,
                name: member.name,
                email: member.email,
              }))}
              selectedUserIds={selected}
              onChange={setSelected}
              triggerLabel={selected.size === 0
                ? T("pages.apps.appDetail.IdentitiesSection.choosePeople")
                : `${selected.size} ${selected.size === 1 ? T("words.person") : T("words.people")} selected`}
            />
          ) : null}

          <p className="text-xs text-muted-foreground">
            {T("pages.apps.appDetail.IdentitiesSection.thisControlsWhoseWork")}
          </p>

          {error ? (
            <InlineBanner tone="warning" compact>
              {error}
            </InlineBanner>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onCancel} disabled={pending}>
            {T("pages.apps.appDetail.IdentitiesSection.cancel")}
          </Button>
          <Button
            disabled={pending || !canSave}
            onClick={() => onSave(scope === "all" ? [] : [...selected])}
          >
            {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {T("pages.apps.appDetail.IdentitiesSection.saveAudience")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Revoke confirmation (PAP-17835 Surface D). Revoke breaks active and future
 * runs, so it is an `AlertDialog` and the destructive action is not the initial
 * focus. The row survives afterwards showing Revoked, which keeps the context
 * and the reconnect path.
 */
export function RevokeGrantDialog({
  grant,
  providerName,
  pending,
  isOwnIdentity,
  credentialPolicy,
  description,
  children,
  onCancel,
  onConfirm,
}: {
  grant: ConnectionGrant;
  providerName: string;
  pending: boolean;
  isOwnIdentity: boolean;
  credentialPolicy: ToolConnectionCredentialPolicy;
  description?: string;
  children?: ReactNode;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const personal = grant.kind === "user";
  const title = personal
    ? isOwnIdentity
      ? T("pages.apps.appDetail.IdentitiesSection.revokeYourProvidernameIdentity", { providerName })
      : T("pages.apps.appDetail.IdentitiesSection.revokeThisProvidernameIdentity", { providerName })
    : T("pages.apps.appDetail.IdentitiesSection.revokeTheOrganizationIdentity");
  const body = personal
    ? isOwnIdentity
      ? T("pages.apps.appDetail.IdentitiesSection.agentsWillStopActing")
      : T("pages.apps.appDetail.IdentitiesSection.agentsWillStopActing2")
    : credentialPolicy === "per_user"
      ? T("pages.apps.appDetail.IdentitiesSection.installedAgentsLoseThis")
      : T("pages.apps.appDetail.IdentitiesSection.eligibleMembersAndInstalled");

  return (
    <AlertDialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <AlertDialogContent className={ANALYTICS_MASK_CLASS}>
        <AlertDialogHeader>
          <AlertDialogTitle className={ANALYTICS_MASK_CLASS}>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description ?? body}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending} autoFocus>
            {T("pages.apps.appDetail.IdentitiesSection.cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            onClick={(event) => {
              event.preventDefault();
              onConfirm();
            }}
          >
            {T("pages.apps.appDetail.IdentitiesSection.revokeIdentity")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
