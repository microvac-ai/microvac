import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { t as T } from "@/i18n";

export function LegacyBoardSendNotice({ onDiscard }: { onDiscard: () => void }) {
  return <AlertDialog>
    <AlertDialogTrigger asChild>
      <Button size="sm" variant="outline">{T("components.chat.LegacyBoardSendNotice.discardSavedDeliveryRecord")}</Button>
    </AlertDialogTrigger>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{T("components.chat.LegacyBoardSendNotice.discardSavedDeliveryRecord2")}</AlertDialogTitle>
        <AlertDialogDescription>
          {T("components.chat.LegacyBoardSendNotice.firstCheckActivityDiscarding")}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>{T("components.chat.LegacyBoardSendNotice.keepRecord")}</AlertDialogCancel>
        <AlertDialogAction onClick={onDiscard}>{T("components.chat.LegacyBoardSendNotice.discardRecord")}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
