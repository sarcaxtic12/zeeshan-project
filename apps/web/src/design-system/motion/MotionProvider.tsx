import React from 'react';
import { LazyMotion, MotionConfig } from 'motion/react';

const loadDomDragFeatures = () =>
  import('./domDragFeatures').then((m) => m.default);

export interface MotionProviderProps {
  children: React.ReactNode;
}

/**
 * Application-wide Motion runtime provider.
 * Lazily loads `domDrag` in strict mode and respects user reduced-motion preferences.
 */
export const MotionProvider: React.FC<MotionProviderProps> = ({ children }) => {
  return (
    <LazyMotion features={loadDomDragFeatures} strict>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  );
};

MotionProvider.displayName = 'MotionProvider';
