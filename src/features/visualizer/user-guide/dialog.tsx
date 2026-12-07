import { useEffect, useMemo, useState } from "react";
import { Compass } from "lucide-react";

import { GUIDE_SECTIONS, type GuideSectionId } from "./content";
import { useVisualizerUi } from "./ui-context";

import { Button } from "~/components/ui/button";
import { useTheme } from "~/hooks/use-theme";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "~/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";

/** Native size of public/userGuide/*-{light,dark}.gif */
const GUIDE_CLIP_WIDTH_PX = 1112;
const GUIDE_CLIP_HEIGHT_PX = 720;

const isTypingTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable="true"], .cm-editor, .cm-content, [role="textbox"]'
    )
  );
};

export default function UserGuideDialog() {
  const {
    guideOpen,
    setGuideOpen,
    guideSectionId,
    setGuideSectionId,
    tourActive,
    reveal,
  } = useVisualizerUi();
  const { theme } = useTheme();
  const [search, setSearch] = useState("");

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "?") return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (tourActive) return;
      event.preventDefault();
      setGuideOpen(!guideOpen);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [guideOpen, setGuideOpen, tourActive]);

  useEffect(() => {
    if (!guideOpen) setSearch("");
  }, [guideOpen]);

  const matches = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return [];
    return GUIDE_SECTIONS.filter((section) => {
      const haystack = [section.title, ...section.body, ...section.keywords]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [search]);

  const selectSection = (id: GuideSectionId) => {
    setGuideSectionId(id);
    setSearch("");
  };

  return (
    <Dialog open={guideOpen} onOpenChange={setGuideOpen}>
      <DialogContent className="flex flex-col gap-2 h-[min(80vh,calc(100vh-2rem))] max-h-[min(80vh,calc(100vh-2rem))] !w-[min(64rem,calc(100%-2rem))] !max-w-none overflow-hidden !overflow-y-hidden">
        <DialogHeader>
          <DialogTitle>User guide</DialogTitle>
          <DialogDescription>
            Short handbook for the visualizer. Press ? to open it again.
          </DialogDescription>
        </DialogHeader>

        <Command
          className="relative overflow-visible rounded-md border border-border !h-auto shrink-0"
          shouldFilter={false}
        >
          <CommandInput
            placeholder="Search the guide..."
            value={search}
            onValueChange={setSearch}
          />
          {search.trim() ? (
            <CommandList className="absolute top-full right-0 left-0 z-10 mt-1 rounded-md border border-border bg-page shadow-md">
              <CommandEmpty>No matching sections.</CommandEmpty>
              <CommandGroup heading="Sections">
                {matches.map((section) => (
                  <CommandItem
                    key={section.id}
                    value={`${section.title} ${section.keywords.join(" ")}`}
                    onSelect={() => selectSection(section.id)}
                  >
                    {section.title}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          ) : null}
        </Command>

        <Tabs
          value={guideSectionId}
          onValueChange={(value) => setGuideSectionId(value as GuideSectionId)}
          className="flex-1 flex flex-col min-h-0"
        >
          <div className="mt-2 flex flex-col gap-4 md:flex-row flex-1 min-h-0 overflow-hidden items-start">
            <TabsList className="flex shrink-0 justify-start items-start self-start h-auto max-w-full overflow-x-auto md:overflow-x-visible">
              <div className="flex-shrink-0 flex gap-2 md:flex-col md:flex-nowrap">
                {GUIDE_SECTIONS.map((section) => (
                  <TabsTrigger
                    key={section.id}
                    value={section.id}
                    className="px-4 py-2 truncate data-[state=active]:bg-neutral justify-start flex-none h-auto"
                  >
                    {section.title}
                  </TabsTrigger>
                ))}
              </div>
            </TabsList>

            <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden">
              {GUIDE_SECTIONS.map((section) => (
                <TabsContent
                  key={section.id}
                  value={section.id}
                  className="flex h-full min-h-0 w-full flex-col gap-3 overflow-y-auto data-[state=active]:flex"
                >
                  <h2 className="medium-title shrink-0">{section.title}</h2>
                  {section.clip && guideSectionId === section.id ? (
                    // The clip takes the height left and keeps its ratio,
                    // narrowed only when the column is too narrow for it.
                    <div className="flex min-h-48 flex-1 items-start">
                      <div
                        className="h-full max-w-full overflow-hidden rounded-md border border-border bg-page"
                        style={{
                          aspectRatio: `${GUIDE_CLIP_WIDTH_PX} / ${GUIDE_CLIP_HEIGHT_PX}`,
                        }}
                      >
                        <img
                          key={`${section.clip}-${theme}`}
                          src={`/userGuide/${section.clip}-${theme}.gif`}
                          alt=""
                          width={GUIDE_CLIP_WIDTH_PX}
                          height={GUIDE_CLIP_HEIGHT_PX}
                          className="block size-full object-cover origin-bottom scale-[1.035] bg-page"
                        />
                      </div>
                    </div>
                  ) : null}
                  <ul className="max-w-prose shrink-0 list-disc space-y-2 pl-5 text-sm leading-relaxed text-typography-secondary">
                    {section.body.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                  {section.cta ? (
                    <div className="shrink-0">
                      <Button onClick={() => reveal(section.cta!.action)}>
                        {section.id === "start" ? <Compass /> : null}
                        {section.cta.label}
                      </Button>
                    </div>
                  ) : null}
                </TabsContent>
              ))}
            </div>
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
