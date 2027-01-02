window.__ModuleLoader__.load({
  id: "@microvac/plugin-publications",
  factory: (require) => {
    require("@microvac/ui").requireVersion("^1.16.0", "@microvac/plugin-publications");
const module = { exports: {} };
    const exports = module.exports;
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name2 in all)
    __defProp(target, name2, { get: all[name2], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client.tsx
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);
var import_ui3 = require("@microvac/ui");

// src/i18n.ts
var import_ui = require("@microvac/ui");

// src/messages.ts
var NAMESPACE = "plugin-publications";
var messages = {
  en: {
    nav: {
      publications: "Publications",
      planning: "Planning"
    },
    page: {
      allStatuses: "All statuses",
      allTypes: "All types",
      approveTheSelection: "Approve the selection",
      approveThisStage: "Approve this stage",
      cancel: "Cancel",
      changeDate: "Change date",
      confirmReject: "Confirm rejection",
      create: "Create",
      createThisPublication: "create this publication",
      editContentDirectly: "Edit content directly",
      filterByStatus: "Filter by status",
      filterByType: "Filter by type",
      loadPublications: "load publications",
      lotApprovalMovesToStage: "Approving moves it to the {{stage}} stage.",
      lotApproveAll: "All good, approve all {{value}}",
      lotApproveAllOne: "All good, approve it",
      lotApproveRestAndSend: "Approve the other {{value}} and send",
      lotApproveRestAndSendOne: "Approve the last one and send",
      lotCommentMissingOn: "Write your comment on number {{value}} to send.",
      lotContentChangedSinceComment: "Changed since the last correction.",
      lotContentUnchangedSinceComment: "Unchanged since the last correction.",
      lotCorrectionComment: "What needs to change?",
      lotCountApproved: "{{value}} approved",
      lotCountApprovedOne: "1 approved",
      lotCountPending: "{{value}} without a verdict",
      lotCountRejected: "{{value}} rejected",
      lotCountRejectedOne: "1 rejected",
      lotCountRework: "{{value}} to correct",
      lotEditMyself: "Edit it myself",
      lotIntro: "Compare the contents of one lot, then send all your verdicts at once. Approving never publishes: you set the date later, in Planning.",
      lotKeepMyVersion: "Keep my version",
      lotKeepVersionFirst: "Keep your version, or cancel, to continue.",
      lotNoLotHint: "Content without a lot stays visible in the List tab.",
      lotNoVerdictYet: "No verdict yet.",
      lotNoneToReview: "No lot to review yet.",
      lotOptionalComment: "Comment (optional)",
      lotPartialFailure: "{{value}} item(s) not saved: check and try again.",
      lotPickALot: "Pick a lot to review",
      lotPillLabel: "{{lotKey}} ({{count}})",
      lotPosition: "{{position}} of {{total}}",
      lotPreviousComment: "Previous comment",
      lotRejectionComment: "Why reject it?",
      lotSendMine: "Send my {{value}} verdicts",
      lotSendMineOne: "Send my verdict",
      lotSendOnlyDecided: "Send only these {{value}} verdicts",
      lotSendOnlyDecidedOne: "Send only this verdict",
      lotSent: "Sent: {{value}}.",
      lotVerdictApprove: "Approve",
      lotVerdictAriaLabel: "{{verdict}} this content",
      lotVerdictCorrect: "Correct",
      lotVerdictGroup: "Verdict on number {{value}}",
      lotWeek: "Week {{value}}",
      mediaUrl: "Media URL",
      mediaUrlPlaceholder: "https://example.com/image.jpg",
      missedDeadline: "Missed deadline",
      newPublication: "New publication",
      nextMonth: "Next month",
      noPublicationsYet: "No publications yet.",
      noScheduledPublicationsYet: "No scheduled publications yet.",
      noTextContent: "No text content.",
      noVerdictsYet: "No decisions yet.",
      planSend: "Plan the send",
      previousMonth: "Previous month",
      publicationText: "Publication text",
      publicationType: "Publication type",
      publications: "Publications",
      reject: "Reject",
      reopen: "Reopen",
      requestRework: "Request rework",
      requestReworkOnThe: "Request rework on the selection",
      saveContent: "Save content",
      saveDate: "Save date",
      scheduledDate: "Scheduled date",
      selectACompanyTo: "Select a company to view publications.",
      selectAPublicationTo: "Select a publication to view its details.",
      selectThisPublication: "Select this publication",
      sendBackForRetouching: "Send back for retouching",
      sendDateValue: "Planned for {{value}}",
      stageImage: "Image",
      stageMedia: "Media",
      stageStoryboard: "Storyboard",
      stageText: "Text",
      stageVideo: "Video",
      statusDraft: "Draft",
      statusFailed: "Failed",
      statusInProduction: "In production",
      statusMediaReview: "Media review",
      statusPublished: "Published",
      statusRejected: "Rejected",
      statusScheduled: "Scheduled",
      statusSendAuthorization: "Send authorization",
      statusStoryboardReview: "Storyboard review",
      statusTextReview: "Text review",
      statusToVerify: "To verify",
      storyboardPlaceholder: "Storyboard: one panel per line",
      submitForReview: "Submit for review",
      typeBlueskyText: "Bluesky text",
      typeLinkedinText: "LinkedIn text",
      typeLinkedinTextMedia: "LinkedIn text and media",
      typeShortVideo: "Short video",
      valueSelected: "{{value}} selected",
      verdictApprove: "Approved",
      verdictComment: "Comment",
      verdictHistory: "Decision history",
      verdictReject: "Rejected",
      verdictReopen: "Reopened",
      verdictRework: "Rework requested",
      versionValue: "Version {{value}}",
      viewList: "List",
      viewReview: "Review"
    }
  },
  fr: {
    nav: {
      publications: "Publications",
      planning: "Planification"
    },
    page: {
      allStatuses: "Tous les statuts",
      allTypes: "Tous les types",
      approveTheSelection: "Approuver la s\xE9lection",
      approveThisStage: "Approuver cette \xE9tape",
      cancel: "Annuler",
      changeDate: "Modifier la date",
      confirmReject: "Confirmer le refus",
      create: "Cr\xE9er",
      createThisPublication: "cr\xE9er cette publication",
      editContentDirectly: "Modifier le contenu directement",
      filterByStatus: "Filtrer par statut",
      filterByType: "Filtrer par type",
      loadPublications: "charger les publications",
      lotApprovalMovesToStage: "Approuver passe \xE0 l'\xE9tape {{stage}}.",
      lotApproveAll: "Tout est bon, j'approuve les {{value}}",
      lotApproveAllOne: "Tout est bon, j'approuve",
      lotApproveRestAndSend: "Approuver les {{value}} autres et envoyer",
      lotApproveRestAndSendOne: "Approuver le dernier et envoyer",
      lotCommentMissingOn: "\xC9cris ton commentaire sur le {{value}} pour pouvoir envoyer.",
      lotContentChangedSinceComment: "Modifi\xE9 depuis la derni\xE8re correction.",
      lotContentUnchangedSinceComment: "Inchang\xE9 depuis la derni\xE8re correction.",
      lotCorrectionComment: "Que faut-il changer ?",
      lotCountApproved: "{{value}} approuv\xE9s",
      lotCountApprovedOne: "1 approuv\xE9",
      lotCountPending: "{{value}} sans verdict",
      lotCountRejected: "{{value}} refus\xE9s",
      lotCountRejectedOne: "1 refus\xE9",
      lotCountRework: "{{value}} \xE0 corriger",
      lotEditMyself: "Retoucher moi-m\xEAme",
      lotIntro: "Compare les contenus d'un m\xEAme lot, puis envoie tous tes verdicts en une fois. Approuver ne publie jamais : tu fixes la date ensuite, dans Planification.",
      lotKeepMyVersion: "Garder ma version",
      lotKeepVersionFirst: "Garde ta version, ou annule, pour continuer.",
      lotNoLotHint: "Les contenus sans lot restent visibles dans l'onglet Liste.",
      lotNoVerdictYet: "Aucun verdict pour l'instant.",
      lotNoneToReview: "Aucun lot \xE0 relire pour l'instant.",
      lotOptionalComment: "Commentaire (facultatif)",
      lotPartialFailure: "{{value}} contenu(s) non enregistr\xE9(s) : v\xE9rifiez puis r\xE9essayez.",
      lotPickALot: "Choisir un lot \xE0 relire",
      lotPillLabel: "{{lotKey}} ({{count}})",
      lotPosition: "{{position}} sur {{total}}",
      lotPreviousComment: "Commentaire pr\xE9c\xE9dent",
      lotRejectionComment: "Pourquoi le refuser ?",
      lotSendMine: "Envoyer mes {{value}} verdicts",
      lotSendMineOne: "Envoyer mon verdict",
      lotSendOnlyDecided: "Envoyer seulement ces {{value}} verdicts",
      lotSendOnlyDecidedOne: "Envoyer seulement ce verdict",
      lotSent: "Envoy\xE9 : {{value}}.",
      lotVerdictApprove: "Approuver",
      lotVerdictAriaLabel: "{{verdict}} ce contenu",
      lotVerdictCorrect: "Corriger",
      lotVerdictGroup: "Verdict sur le {{value}}",
      lotWeek: "Semaine {{value}}",
      mediaUrl: "URL du m\xE9dia",
      mediaUrlPlaceholder: "https://example.com/image.jpg",
      missedDeadline: "\xC9ch\xE9ance manqu\xE9e",
      newPublication: "Nouvelle publication",
      nextMonth: "Mois suivant",
      noPublicationsYet: "Aucune publication pour l'instant.",
      noScheduledPublicationsYet: "Aucune publication programm\xE9e pour l'instant.",
      noTextContent: "Aucun contenu texte.",
      noVerdictsYet: "Aucune d\xE9cision pour l'instant.",
      planSend: "Planifier l'envoi",
      previousMonth: "Mois pr\xE9c\xE9dent",
      publicationText: "Texte de la publication",
      publicationType: "Type de publication",
      publications: "Publications",
      reject: "Refuser",
      reopen: "Rouvrir",
      requestRework: "Demander une retouche",
      requestReworkOnThe: "Demander une retouche sur la s\xE9lection",
      saveContent: "Enregistrer le contenu",
      saveDate: "Enregistrer la date",
      scheduledDate: "Date programm\xE9e",
      selectACompanyTo: "S\xE9lectionnez une entreprise pour voir les publications.",
      selectAPublicationTo: "S\xE9lectionnez une publication pour voir ses d\xE9tails.",
      selectThisPublication: "S\xE9lectionner cette publication",
      sendBackForRetouching: "Renvoyer en retouche",
      sendDateValue: "Envoi pr\xE9vu le {{value}}",
      stageImage: "Image",
      stageMedia: "M\xE9dia",
      stageStoryboard: "Storyboard",
      stageText: "Texte",
      stageVideo: "Vid\xE9o",
      statusDraft: "Brouillon",
      statusFailed: "\xC9chec",
      statusInProduction: "En production",
      statusMediaReview: "Revue m\xE9dia",
      statusPublished: "Publi\xE9",
      statusRejected: "Refus\xE9",
      statusScheduled: "Programm\xE9",
      statusSendAuthorization: "Autorisation d'envoi",
      statusStoryboardReview: "Revue storyboard",
      statusTextReview: "Revue texte",
      statusToVerify: "\xC0 v\xE9rifier",
      storyboardPlaceholder: "Storyboard : un panneau par ligne",
      submitForReview: "Soumettre \xE0 la revue",
      typeBlueskyText: "Bluesky, texte",
      typeLinkedinText: "LinkedIn, texte",
      typeLinkedinTextMedia: "LinkedIn, texte et m\xE9dia",
      typeShortVideo: "Vid\xE9o courte",
      valueSelected: "{{value}} s\xE9lectionn\xE9e(s)",
      verdictApprove: "Approuv\xE9",
      verdictComment: "Commentaire",
      verdictHistory: "Historique des d\xE9cisions",
      verdictReject: "Refus\xE9",
      verdictReopen: "Rouvert",
      verdictRework: "Retouche demand\xE9e",
      versionValue: "Version {{value}}",
      viewList: "Liste",
      viewReview: "Relecture"
    }
  }
};

// src/i18n.ts
var t = import_ui.i18n.register(NAMESPACE, messages);

// src/usePlanningCount.ts
var import_ui2 = require("@microvac/ui");
var DATE_AWAITING_STATUS = "send_authorization";
var REFRESH_MS = 6e4;
function isPendingAdvance(publication, now) {
  return publication.status === "scheduled" && publication.requestedScheduledAt !== null && new Date(publication.requestedScheduledAt).getTime() > now;
}
function usePlanningCount({ companyId }) {
  const query = (0, import_ui2.useQuery)({
    queryKey: import_ui2.queryKeys.publications.list(companyId ?? ""),
    queryFn: () => import_ui2.api.get(`/companies/${companyId}/publications`),
    enabled: Boolean(companyId),
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true
  });
  if (!companyId || query.isPending || query.error) return void 0;
  const now = Date.now();
  return (query.data ?? []).filter((item) => item.status === DATE_AWAITING_STATUS || isPendingAdvance(item, now)).length;
}

// src/client.tsx
var name = "@microvac/plugin-publications";
var inject = ["pages"];
function apply(ctx) {
  ctx.pages.provide("publications", {
    id: name,
    component: import_ui3.upstream.Publications,
    navigation: { label: () => t("nav.publications"), icon: import_ui3.icons.FileText, to: "/publications" }
  });
  ctx.pages.provide("planning", {
    id: name,
    component: import_ui3.upstream.Planning,
    navigation: { label: () => t("nav.planning"), icon: import_ui3.icons.Calendar, to: "/planning" },
    useCount: usePlanningCount
  });
}

    return module.exports;
  },
});
