import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SlidersHorizontal } from "lucide-react";
import { useTranslation } from "@/i18n";
import { HOME_DISPLAY_SORT_VALUES, type HomeDisplayPrefs, type HomeDisplaySort } from "./displayPrefs";

/**
 * MON-1827: one "Display" popover grouping the home page's sort order,
 * hide-inactive and favorites-first controls, so the toolbar stays short
 * while still giving full control. Every change calls `onChange` immediately;
 * the caller persists it as the new default (preferences.ts), per the
 * request: "à chaque fois qu'on fait un changement ... ça devient le défaut".
 */
export function HomeDisplayFilterButton({
  prefs,
  onChange,
}: {
  prefs: HomeDisplayPrefs;
  onChange: (next: HomeDisplayPrefs) => void;
}) {
  const { t } = useTranslation();
  const sortLabels: Record<HomeDisplaySort, string> = {
    activity: t("microvac.home.display.sortBy.activity"),
    name: t("microvac.home.display.sortBy.name"),
  };
  const activeCount = (prefs.hideInactive ? 1 : 0) + (prefs.favoritesFirst ? 1 : 0);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="text-xs" data-home-display-filter-trigger="">
          <SlidersHorizontal className="h-3.5 w-3.5 sm:mr-1" />
          <span className="hidden sm:inline">{t("microvac.home.display.label")}</span>
          {activeCount > 0 ? <span className="ml-1 text-(length:--text-nano) font-medium">{activeCount}</span> : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-3" data-home-display-filter-panel="">
        <div className="space-y-1">
          <span className="text-xs font-medium text-muted-foreground">{t("microvac.home.display.sortBy.label")}</span>
          <div className="flex gap-1" role="group" aria-label={t("microvac.home.display.sortBy.label")}>
            {HOME_DISPLAY_SORT_VALUES.map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={prefs.sortBy === value ? "secondary" : "ghost"}
                aria-pressed={prefs.sortBy === value}
                onClick={() => onChange({ ...prefs, sortBy: value })}
                data-home-display-sort-by={value}
              >
                {sortLabels[value]}
              </Button>
            ))}
          </div>
        </div>
        <label className="flex cursor-pointer items-center gap-2 rounded-sm px-1 py-1 hover:bg-accent/50">
          <Checkbox
            checked={prefs.favoritesFirst}
            onCheckedChange={(checked) => onChange({ ...prefs, favoritesFirst: checked === true })}
            data-home-display-favorites-first=""
          />
          <span className="text-sm">{t("microvac.home.display.favoritesFirst")}</span>
        </label>
        <label className="flex cursor-pointer items-center gap-2 rounded-sm px-1 py-1 hover:bg-accent/50">
          <Checkbox
            checked={prefs.hideInactive}
            onCheckedChange={(checked) => onChange({ ...prefs, hideInactive: checked === true })}
            data-home-display-hide-inactive=""
          />
          <span className="text-sm">{t("microvac.home.display.hideInactive")}</span>
        </label>
      </PopoverContent>
    </Popover>
  );
}
