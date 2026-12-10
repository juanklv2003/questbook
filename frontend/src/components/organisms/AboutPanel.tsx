import {
  ArrowRight,
  BookOpen,
  GraduationCap,
  Library,
  Settings,
  TrendingUp,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "../atoms/Button";
import { useLanguage } from "../../i18n/LanguageContext";
import type { TranslationKey } from "../../i18n/LanguageContext";

export interface AboutPanelProps {
  /** Closes the panel, returns to the library and opens the guided tour. */
  onStartTour: () => void;
}

interface AboutSection {
  id: string;
  icon: LucideIcon;
  titleKey: TranslationKey;
  bodyKey: TranslationKey;
}

const SECTIONS: AboutSection[] = [
  {
    id: "library",
    icon: Library,
    titleKey: "about.libraryTitle",
    bodyKey: "about.libraryBody",
  },
  {
    id: "study",
    icon: BookOpen,
    titleKey: "about.studyTitle",
    bodyKey: "about.studyBody",
  },
  {
    id: "exams",
    icon: GraduationCap,
    titleKey: "about.examsTitle",
    bodyKey: "about.examsBody",
  },
  {
    id: "progress",
    icon: TrendingUp,
    titleKey: "about.progressTitle",
    bodyKey: "about.progressBody",
  },
  {
    id: "settings",
    icon: Settings,
    titleKey: "about.settingsTitle",
    bodyKey: "about.settingsBody",
  },
];

/**
 * About panel — purely presentational (no fetching, no app state).
 * Intro block, one section per app area with an icon badge, and a highlighted
 * card that replays the guided tour. Tuned for the 430px drawer and 360px.
 */
export function AboutPanel({ onStartTour }: AboutPanelProps) {
  const { t } = useLanguage();

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="about-intro-title">
        <h3
          id="about-intro-title"
          className="text-sm font-semibold tracking-tight"
        >
          {t("about.introTitle")}
        </h3>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          {t("about.introBody")}
        </p>
        <p className="mt-3 flex items-center gap-2 text-sm font-medium">
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
          />
          {t("about.introBullet1")}
        </p>
      </section>

      <div className="flex flex-col gap-4">
        {SECTIONS.map(({ id, icon: Icon, titleKey, bodyKey }) => (
          <section
            key={id}
            aria-labelledby={`about-${id}-title`}
            className="flex gap-3"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Icon className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h4
                id={`about-${id}-title`}
                className="text-sm font-semibold tracking-tight"
              >
                {t(titleKey)}
              </h4>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                {t(bodyKey)}
              </p>
            </div>
          </section>
        ))}
      </div>

      <div className="rounded-xl border bg-muted/40 p-4">
        <h3 className="text-sm font-semibold tracking-tight">
          {t("about.tourTitle")}
        </h3>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          {t("about.tourBody")}
        </p>
        <Button type="button" onClick={onStartTour} className="mt-3 gap-2">
          {t("about.tourCta")}
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
