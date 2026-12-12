'use client';
import { Archive, Braces, FileText, Globe, Image, Presentation, Sheet, type LucideIcon } from 'lucide-react';
import { SAMPLES, type Sample } from '@/lib/samples';

/** One icon per format family, so the groups can be told apart at a glance. */
const ICONS: Record<string, LucideIcon> = {
  Word: FileText,
  Excel: Sheet,
  PowerPoint: Presentation,
  'Office 97–2003': FileText,
  PDF: FileText,
  OpenDocument: FileText,
  'Rich Text': FileText,
  Data: Braces,
  'Text and code': Braces,
  Images: Image,
  'Mail and archives': Archive,
  'Web and media': Globe,
};

const GROUPS: [group: string, samples: Sample[]][] = [...new Set(SAMPLES.map((s) => s.group))].map((g) => [g, SAMPLES.filter((s) => s.group === g)]);

const ext = (file: string) => file.slice(file.lastIndexOf('.') + 1).toUpperCase();

/**
 * Every sample, grouped by format: a tile shows the file's extension, its name and what it shows
 * off. The open one is marked with the highlighter, as on the home page's format strip.
 */
export function SampleGallery({ value, onPick }: { value: string | undefined; onPick: (file: string) => void }) {
  return (
    <div className="flex flex-col gap-4" role="group" aria-label="Samples">
      {GROUPS.map(([group, samples]) => {
        const Icon = ICONS[group] ?? FileText;
        const id = `pg-group-${group.replace(/\W+/g, '-').toLowerCase()}`;
        return (
          <section key={group} aria-labelledby={id} className="flex flex-col gap-1.5">
            <h3 id={id} className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Icon className="size-3.5" aria-hidden="true" />
              {group}
            </h3>
            <ul className="grid grid-cols-2 gap-1.5">
              {samples.map((s) => {
                const current = s.file === value;
                return (
                  <li key={s.file} className="min-w-0">
                    <button
                      type="button"
                      aria-pressed={current}
                      title={s.file}
                      data-sample={s.file}
                      onClick={() => onPick(s.file)}
                      className="flex size-full min-h-14 flex-col items-start gap-0.5 rounded-md border bg-card px-2.5 py-2 text-left transition-colors hover:border-foreground/30 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-pressed:border-transparent aria-pressed:bg-highlighter aria-pressed:text-[#172033]"
                    >
                      <span className="flex w-full items-baseline justify-between gap-2">
                        <span className="min-w-0 text-sm leading-snug font-medium">{s.label}</span>
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground in-aria-pressed:text-[#172033]/70">{ext(s.file)}</span>
                      </span>
                      {s.note && <span className="line-clamp-2 text-xs leading-snug text-muted-foreground in-aria-pressed:text-[#172033]/75">{s.note}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
