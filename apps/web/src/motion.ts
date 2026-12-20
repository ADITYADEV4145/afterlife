import { useGSAP } from '@gsap/react';
import { gsap } from 'gsap';
import type { RefObject } from 'react';

gsap.registerPlugin(useGSAP);

export { gsap };

export function useWorkspaceMotion<T extends HTMLElement>(
  scope: RefObject<T | null>,
  dependencies: unknown[],
  animate: (element: T) => void | (() => void)
) {
  useGSAP(
    () => {
      const element = scope.current;
      if (!element) return;
      const media = gsap.matchMedia();
      media.add('(prefers-reduced-motion: no-preference)', () => animate(element));
      return () => media.revert();
    },
    { scope, dependencies, revertOnUpdate: true }
  );
}
