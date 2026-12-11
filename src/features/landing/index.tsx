import { gsap } from "gsap";
import SplitText from "gsap/SplitText";
import ScrollTrigger from "gsap/ScrollTrigger";
import { useEffect, useState } from "react";
import { Loader } from "lucide-react";

import Header from "./sections/header";
import NetworkBackground from "./network-background";
import SeparatorOnScroll from "./separator-on-scroll";
import Teams from "./sections/teams";
import ScrollCarousel from "./sections/features";
import HowItWorks from "./sections/how-it-works";
import Copilot from "./sections/copilot";
import CTA from "./sections/cta";
import Footer from "./sections/footer";
import ScrollUp from "./scroll-up";
import { scrollToSection } from "./sections/header/navbar/sections";

// Assets to preload
const ASSETS = [
  "unsw.svg",
  "page.png",
  "import.gif",
  "visualizer.gif",
  "algorithm_query.gif",
  "export.gif",
];

export default function Home() {
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    const start = performance.now();

    // Initiates network request to fetch and stores
    // in the cache
    const preloadImage = (src: string) =>
      new Promise<void>((resolve) => {
        const img = new Image();
        img.onload = img.onerror = () => resolve();
        img.src = src;
      });

    const loadAll = async () => {
      // Wait for fonts and images
      await Promise.all([
        document.fonts.ready ?? Promise.resolve(),
        ...ASSETS.map(preloadImage),
      ]);

      gsap.registerPlugin(SplitText, ScrollTrigger);

      // Ensure min duration (for animation pacing)
      const elapsed = performance.now() - start;
      const minDuration = 1000;
      if (elapsed < minDuration)
        await new Promise((r) => setTimeout(r, minDuration - elapsed));

      // Fade out splash
      gsap.to(".loading-overlay", {
        opacity: 0,
        duration: 1,
        ease: "power4.out",
        onComplete: () => setIsLoaded(true),
      });
    };

    loadAll();
  }, []);

  // Images that load after the pins are measured (the partner logos are not
  // preloaded) move every section below them, so measure the pins again.
  // A link such as /#teams is followed only once the page has rendered.
  useEffect(() => {
    if (!isLoaded) return;
    const refresh = () => ScrollTrigger.refresh();
    const pending = Array.from(document.images).filter((img) => !img.complete);
    pending.forEach((img) => img.addEventListener("load", refresh));
    const hash = window.location.hash.slice(1);
    const timer = hash
      ? window.setTimeout(() => scrollToSection(hash), 100)
      : 0;
    return () => {
      pending.forEach((img) => img.removeEventListener("load", refresh));
      window.clearTimeout(timer);
    };
  }, [isLoaded]);

  if (!isLoaded) {
    return (
      <div className="loading-overlay fixed inset-0 z-[9999] grid place-items-center bg-black text-white transition-opacity">
        <Loader className="animate-spin" />
      </div>
    );
  }

  return (
    <main className="relative bg-black text-white">
      <NetworkBackground />
      <Header />
      <SeparatorOnScroll />
      <Teams />
      <SeparatorOnScroll />
      <ScrollCarousel />
      <SeparatorOnScroll />
      <HowItWorks />
      <SeparatorOnScroll />
      <Copilot />
      <SeparatorOnScroll />
      <CTA />
      <Footer />
      <ScrollUp />
    </main>
  );
}
