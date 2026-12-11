import FadeUpCopy from "../fade-up-copy";
import TextBlurCopy from "../text-blur-copy";

export default function Teams() {
  return (
    <section
      id="teams"
      className="text-center space-y-6 my-[10%] mx-auto w-4/5"
    >
      <TextBlurCopy>
        <p className="text-lg">Developed by individuals and teams at</p>
      </TextBlurCopy>
      <FadeUpCopy>
        <div className="flex flex-wrap items-center justify-center gap-12">
          <a
            href="https://www.unsw.edu.au/"
            target="_blank"
            rel="noreferrer"
            aria-label="UNSW Sydney"
          >
            <img
              alt="UNSW"
              src="/unsw.svg"
              className="inline-block h-24 w-auto"
            />
          </a>
          <a
            href="https://www.sydney.edu.au/"
            target="_blank"
            rel="noreferrer"
            aria-label="The University of Sydney"
          >
            <img
              alt="The University of Sydney"
              src="https://wptheme.sydney.edu.au/assets/img/UoS_logo.svg"
              className="inline-block h-24 w-auto brightness-0 invert"
            />
          </a>
          <a
            href="https://raids-lab.com/join/"
            target="_blank"
            rel="noreferrer"
            aria-label="RAIDS Lab — join"
            className="inline-flex h-24 items-center px-2 text-4xl font-semibold tracking-tight text-foreground"
          >
            RAIDS Lab
          </a>
        </div>
      </FadeUpCopy>
    </section>
  );
}
