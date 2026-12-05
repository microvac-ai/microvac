import { t as T } from "@/i18n";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface ShortcutEntry {
  keys: string[];
  label: string;
  /** Render keys as a simultaneous chord (joined with "+") rather than a
   *  "then" sequence. */
  combo?: boolean;
}

interface ShortcutSection {
  title: string;
  shortcuts: ShortcutEntry[];
}

const sections: ShortcutSection[] = [
  {
    get title() { return T("components.KeyboardShortcutsCheatsheet.inbox"); },
    shortcuts: [
      { keys: ["j"], get label() { return T("components.KeyboardShortcutsCheatsheet.moveDown"); } },
      { keys: ["↓"], get label() { return T("components.KeyboardShortcutsCheatsheet.moveDown"); } },
      { keys: ["k"], get label() { return T("components.KeyboardShortcutsCheatsheet.moveUp"); } },
      { keys: ["↑"], get label() { return T("components.KeyboardShortcutsCheatsheet.moveUp"); } },
      { keys: ["←"], get label() { return T("components.KeyboardShortcutsCheatsheet.collapseSelectedGroup"); } },
      { keys: ["→"], get label() { return T("components.KeyboardShortcutsCheatsheet.expandSelectedGroup"); } },
      { keys: ["Enter"], get label() { return T("components.KeyboardShortcutsCheatsheet.openSelectedItem"); } },
      { keys: ["a"], get label() { return T("components.KeyboardShortcutsCheatsheet.archiveItem"); } },
      { keys: ["y"], get label() { return T("components.KeyboardShortcutsCheatsheet.archiveItem"); } },
      { keys: ["r"], get label() { return T("components.KeyboardShortcutsCheatsheet.markAsRead"); } },
      { keys: ["U"], get label() { return T("components.KeyboardShortcutsCheatsheet.markAsUnread"); } },
    ],
  },
  {
    get title() { return T("components.KeyboardShortcutsCheatsheet.taskDetail"); },
    shortcuts: [
      { keys: ["y"], get label() { return T("components.KeyboardShortcutsCheatsheet.quickArchiveBackTo"); } },
      { keys: ["g", "i"], get label() { return T("components.KeyboardShortcutsCheatsheet.goToInbox"); } },
      { keys: ["g", "c"], get label() { return T("components.KeyboardShortcutsCheatsheet.focusCommentComposer"); } },
    ],
  },
  {
    get title() { return T("components.KeyboardShortcutsCheatsheet.decisions"); },
    shortcuts: [
      { keys: ["j"], get label() { return T("components.KeyboardShortcutsCheatsheet.moveDown"); } },
      { keys: ["↓"], get label() { return T("components.KeyboardShortcutsCheatsheet.moveDown"); } },
      { keys: ["k"], get label() { return T("components.KeyboardShortcutsCheatsheet.moveUp"); } },
      { keys: ["↑"], get label() { return T("components.KeyboardShortcutsCheatsheet.moveUp"); } },
      { keys: ["Enter"], get label() { return T("components.KeyboardShortcutsCheatsheet.openOrCloseSelected"); } },
      { keys: ["x"], get label() { return T("components.KeyboardShortcutsCheatsheet.dismissSelectedDecision"); } },
    ],
  },
  {
    get title() { return T("components.KeyboardShortcutsCheatsheet.global"); },
    shortcuts: [
      { keys: ["/"], get label() { return T("components.KeyboardShortcutsCheatsheet.searchCurrentPageOr"); } },
      { keys: ["c"], get label() { return T("components.KeyboardShortcutsCheatsheet.newTask"); } },
      { keys: ["["], get label() { return T("components.KeyboardShortcutsCheatsheet.toggleSidebar"); } },
      { keys: ["]"], get label() { return T("components.KeyboardShortcutsCheatsheet.togglePanel"); } },
      { keys: ["?"], get label() { return T("components.KeyboardShortcutsCheatsheet.showKeyboardShortcuts"); } },
    ],
  },
];

function KeyCap({ children }: { children: string }) {
  return (
    <kbd className="inline-flex h-6 min-w-6 items-center justify-center rounded border border-border bg-muted px-1.5 font-mono text-xs font-medium text-foreground shadow-(--shadow-extract-10)">
      {children}
    </kbd>
  );
}

export function KeyboardShortcutsCheatsheetContent() {
  return (
    <>
      <div className="divide-y divide-border border-t border-border">
        {sections.map((section) => (
          <div key={section.title} className="px-5 py-3">
            <h3 className="mb-2 text-(length:--text-micro) font-semibold uppercase tracking-wider text-muted-foreground">
              {section.title}
            </h3>
            <div className="space-y-1.5">
              {section.shortcuts.map((shortcut) => (
                <div
                  key={shortcut.label + shortcut.keys.join()}
                  className="flex items-center justify-between gap-4"
                >
                  <span className="text-sm text-foreground/90">{shortcut.label}</span>
                  <div className="flex items-center gap-1">
                    {shortcut.keys.map((key, i) => (
                      <span key={key} className="flex items-center gap-1">
                        {i > 0 && (
                          <span className="text-xs text-muted-foreground">
                            {shortcut.combo ? "+" : "then"}
                          </span>
                        )}
                        <KeyCap>{key}</KeyCap>
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="border-t border-border px-5 py-3">
        <p className="text-xs text-muted-foreground">
          {T("components.KeyboardShortcutsCheatsheet.press")} <KeyCap>{T("components.KeyboardShortcutsCheatsheet.esc")}</KeyCap> {T("components.KeyboardShortcutsCheatsheet.toCloseShortcutsAre")}
        </p>
      </div>
    </>
  );
}

export function KeyboardShortcutsCheatsheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md gap-0 p-0 overflow-hidden" showCloseButton={false}>
        <DialogHeader className="px-5 pt-5 pb-3">
          <DialogTitle className="text-base">{T("components.KeyboardShortcutsCheatsheet.keyboardShortcuts")}</DialogTitle>
        </DialogHeader>
        <KeyboardShortcutsCheatsheetContent />
      </DialogContent>
    </Dialog>
  );
}
