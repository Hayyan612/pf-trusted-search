"use client";

import { motion } from "motion/react";
import { SearchX } from "lucide-react";
import { saveBrief } from "@/lib/brief-store";
import type { Brief } from "@/lib/brief";
import type { NoMatch } from "@/lib/match";
import { cn } from "@/lib/utils";

/**
 * Shown instead of a bare "0 fit": why nothing fits this brief, and one-tap changes that bring flats back.
 * Tapping a change saves the new brief, so the shortlist and Scout update straight away.
 */
export function NoMatchCard({ brief, noMatch, compact = false }: { brief: Brief; noMatch: NoMatch; compact?: boolean }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      role="status"
      className={cn("space-y-3 rounded-xl border border-dashed border-amber-300 bg-amber-50/60", compact ? "p-3" : "p-4")}
    >
      <div className="flex gap-2">
        <SearchX className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden />
        <div className="space-y-1">
          <p className={cn("font-medium text-foreground", compact ? "text-[13px]" : "text-[14px]")}>Nothing fits this brief yet</p>
          <p className={cn("text-muted-foreground", compact ? "text-[12px]" : "text-[13px]")}>{noMatch.reason}</p>
        </div>
      </div>
      {noMatch.fixes.length > 0 ? (
        <div className="space-y-1.5">
          <p className="text-[12px] font-medium text-muted-foreground">Change your search:</p>
          <div className="flex flex-wrap gap-2">
            {noMatch.fixes.map((f) => (
              <motion.button
                key={f.label}
                type="button"
                whileTap={{ scale: 0.97 }}
                onClick={() => saveBrief({ ...brief, ...f.patch })}
                className="rounded-full border border-primary/30 bg-background px-3 py-1.5 text-[13px] text-primary transition-colors hover:bg-accent"
              >
                {f.label} <span className="text-muted-foreground">· {f.count} {f.count === 1 ? "flat" : "flats"}</span>
              </motion.button>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-[12px] text-muted-foreground">Try changing your budget, bedrooms or furnishing in your brief.</p>
      )}
    </motion.div>
  );
}
